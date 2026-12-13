import { Cause, Effect, Exit, Layer, Option, Schema, SchemaIssue } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import type { HttpApi, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CLIENT_ID_HEADER } from '#layers/core/shared/realtime'
import { tabClientId } from './client-id'

/**
 * The error an API call rejects with: the shape `$fetch` threw, so the app's error readers
 * (`err.data?.statusMessage`, `err.statusCode === 404`) keep working (D17). `data` is the
 * response body: `{ statusCode, statusMessage, data: { code, … } }` for knbun's errors.
 */
export class ApiError extends Error {
  readonly statusCode: number
  readonly statusMessage: string
  readonly data: { statusCode?: number, statusMessage?: string, message?: string, data?: Record<string, unknown> } | undefined

  constructor(statusCode: number, statusMessage: string, data?: ApiError['data']) {
    super(`${statusCode} ${statusMessage}`)
    this.name = 'ApiError'
    this.statusCode = statusCode
    this.statusMessage = statusMessage
    this.data = data
  }
}

/** One part of a request (`params`, `payload`…), in its encoded form: what the user typed. */
type RequestPart<Key extends string, S> = [S] extends [never] ? unknown : { readonly [K in Key]: Declared<S>['Encoded'] }
/** The schema a domain declared, under the wire codec HttpApi wraps it in. */
type Declared<S> = S extends Schema.toCodecJson<infer Inner> | Schema.toCodecStringTree<infer Inner> ? Inner : S extends Schema.Top ? S : never
type RequestOf<E extends HttpApiEndpoint.ConstraintRequest> = RequestPart<'params', E['~Params']> & RequestPart<'query', E['~Query']> & RequestPart<'payload', E['~Payload']>
/**
 * An endpoint as a function returning a Promise of its success body, for Pinia Colada. The
 * body is the JSON as sent (`$fetch`'s answer), typed by the success schema, whose decoded
 * and encoded sides are the same for every knbun response.
 */
type PromiseMethod<E extends HttpApiEndpoint.ConstraintRequest> = unknown extends RequestOf<E>
  ? () => Promise<HttpApiClient.SuccessType<E['~Success']>>
  : (request: RequestOf<E>) => Promise<HttpApiClient.SuccessType<E['~Success']>>
type PromiseClient<A> = A extends HttpApi.HttpApi<infer _Id, infer Groups> ? {
  readonly [Group in Groups as HttpApiGroup.Identifier<Group>]: {
    readonly [E in Extract<HttpApiGroup.Endpoints<Group>, HttpApiEndpoint.ConstraintRequest> as HttpApiEndpoint.Identifier<E>]: PromiseMethod<E>
  }
} : never
export type KnbunApiClient = PromiseClient<typeof Api>

/**
 * The API as the browser sends it: request schemas (params, query, payload) keep only their
 * encoded side, so the client checks the shape and the server alone decodes (trims,
 * uppercases, enforces the rules) and answers 400 as it always did. Without this, a team
 * key typed "eng" would fail the client's encoding against the decoded `ENG` pattern.
 * Relies on effect/http-api internals (pinned at 4.2.1, RISK-004).
 */
function wireApi<A>(source: A): A {
  const api = source as unknown as HttpApi.Top
  const copy = <T extends object>(source: T, overrides: Partial<T>): T =>
    Object.assign(Object.setPrototypeOf(function () {}, Object.getPrototypeOf(source)), source, overrides)
  const encodedOrUndefined = (schema: Schema.Top | undefined) => schema === undefined ? undefined : Schema.toEncoded(schema)
  const endpoint = (e: HttpApiEndpoint.Top) => copy(e, {
    params: encodedOrUndefined(e.params),
    query: encodedOrUndefined(e.query),
    payload: new Map([...e.payload].map(([contentType, entry]) => [contentType, { ...entry, schemas: entry.schemas.map(s => Schema.toEncoded(s)) }])) as unknown as HttpApiEndpoint.Top['payload']
  } as Partial<HttpApiEndpoint.Top>)
  const group = (g: HttpApiGroup.Top) => copy(g, {
    endpoints: Object.fromEntries(Object.entries(g.endpoints).map(([name, e]) => [name, endpoint(e as HttpApiEndpoint.Top)]))
  } as Partial<HttpApiGroup.Top>)
  return copy(api, {
    groups: Object.fromEntries(Object.entries(api.groups).map(([name, g]) => [name, group(g as HttpApiGroup.Top)]))
  } as Partial<HttpApi.Top>) as unknown as A
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/**
 * The `$fetch`-shaped error for a response that is not a success: the server's own error
 * body, else (a proxy's HTML page, an empty body) the HTTP status text, as `$fetch` had.
 * Never the URL, which may hold a secret (an invite token).
 */
async function errorFromResponse(response: HttpClientResponse.HttpClientResponse): Promise<ApiError> {
  const body = await Effect.runPromise(Effect.orElseSucceed(response.json, () => undefined))
  const data = body !== null && typeof body === 'object' && !Array.isArray(body) ? body as ApiError['data'] : undefined
  // After the body is read, so handing the web Response over changes nothing.
  const statusText = Option.getOrUndefined(HttpClientResponse.toWeb(response))?.statusText
  return new ApiError(response.status, data?.statusMessage ?? (statusText || `Request failed (${response.status})`), data)
}

/**
 * The error for a call that got no response: a request the client could not encode (the
 * 400 the server would have answered had it gone out), else what failed (the network).
 */
function errorFromCause(cause: Cause.Cause<unknown>): unknown {
  const invalid = cause.reasons.filter(Cause.isFailReason).map(reason => reason.error).find(Schema.isSchemaError)
  if (invalid !== undefined) {
    const issues = formatIssues(invalid.issue).issues.map(({ path, message }) => ({ path: (path ?? []).map(String), message }))
    return new ApiError(400, 'Invalid request', { statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid', issues } })
  }
  return Cause.squash(cause)
}

type EndpointMethod = (request: unknown) => Effect.Effect<HttpClientResponse.HttpClientResponse, unknown>

/**
 * A typed client for the knbun API (`Api`, from every domain's `shared/api.ts`) whose
 * methods return Promises, e.g. `apiClient.labels.list({ params: { slug } })`. Every request
 * says which tab sent it (`clientId`, the SSE origin). Requests go to `baseUrl` (the page's
 * origin) with the session cookie, through `fetch` (tests pass the server's handler).
 */
export function makeApiClient(options: { clientId: string, baseUrl?: string, fetch?: typeof globalThis.fetch }): KnbunApiClient {
  const http = Layer.provide(FetchHttpClient.layer, options.fetch === undefined ? Layer.empty : Layer.succeed(FetchHttpClient.Fetch, options.fetch))
  const api = wireApi(Api)
  const make = HttpApiClient.make(api, {
    baseUrl: options.baseUrl ?? globalThis.location?.origin,
    transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader(CLIENT_ID_HEADER, options.clientId))
  }).pipe(Effect.provide(http)) as Effect.Effect<unknown>
  const client = Effect.runSync(make) as Record<string, Record<string, EndpointMethod>>
  const decoders = new Map<string, (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<unknown, unknown>>()
  const decoderFor = (group: string, endpoint: string) => {
    const key = `${group}.${endpoint}`
    let decode = decoders.get(key)
    if (decode === undefined) {
      decode = HttpApiClient.decodeResponse(api, { group, endpoint } as never) as unknown as (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<unknown, unknown>
      decoders.set(key, decode)
    }
    return decode
  }

  /**
   * Sends the request and answers what `$fetch` answered: the JSON body of a success
   * (nothing for a 204), or an ApiError. The body is checked against the endpoint's success
   * schema, but a mismatch (the server and this tab on different versions) is only logged:
   * the request already took effect, so it must not read as a failure.
   */
  const call = async (group: string, endpoint: string, method: EndpointMethod, request: unknown) => {
    // As `$fetch` did, the body goes out as JSON: undefined fields are left out.
    const sent = request !== null && typeof request === 'object' && 'payload' in request
      ? { ...request, payload: JSON.parse(JSON.stringify(request.payload ?? null)) ?? undefined }
      : request ?? {}
    // No trace headers: the server does not read them, and `$fetch` sent none.
    const exit = await Effect.runPromiseExit(method({ ...sent as object, responseMode: 'response-only' }).pipe(
      Effect.provideService(HttpClient.TracerPropagationEnabled, false)
    ))
    if (Exit.isFailure(exit)) {
      throw errorFromCause(exit.cause)
    }
    const response = exit.value
    if (response.status < 200 || response.status >= 300) {
      throw await errorFromResponse(response)
    }
    // As `$fetch` did: JSON when it parses, else the text, and nothing for an empty body.
    const text = await Effect.runPromise(response.text)
    if (response.status === 204 || text === '') {
      return undefined
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      console.warn(`[knbun] ${group}.${endpoint} answered a body that is not JSON`)
      return text
    }
    const checked = await Effect.runPromiseExit(decoderFor(group, endpoint)(response))
    if (Exit.isFailure(checked)) {
      // Where it differs, never the values: the body may hold a secret shown once (a token).
      const invalid = checked.cause.reasons.filter(Cause.isFailReason).map(reason => reason.error).find(Schema.isSchemaError)
      const where = invalid === undefined ? [] : formatIssues(invalid.issue).issues.map(({ path, message }) => `${(path ?? []).join('.')}: ${message}`)
      console.warn(`[knbun] ${group}.${endpoint} answered a body its schema does not describe`, where)
    }
    return body
  }
  return Object.fromEntries(Object.entries(client).map(([group, methods]) => [
    group,
    Object.fromEntries(Object.entries(methods).map(([name, method]) => [name, (request?: unknown) => call(group, name, method, request)]))
  ])) as unknown as KnbunApiClient
}

let shared: KnbunApiClient | undefined

/** The app's API client (this tab's client id, same origin), made on first use. */
export function useApiClient(): KnbunApiClient {
  shared ??= makeApiClient({ clientId: tabClientId })
  return shared
}
