import { Cause, Effect, Exit, Layer, Schema, SchemaIssue } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientRequest } from 'effect/http'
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
/** An endpoint as a function returning a Promise of its decoded success, for Pinia Colada. */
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

/** The `$fetch`-shaped error for a failed call: the server's own error body when it answered. */
async function toApiError(cause: Cause.Cause<unknown>): Promise<unknown> {
  const failures = cause.reasons.filter(Cause.isFailReason).map(reason => reason.error)
  const answered = failures.find(error => HttpClientError.isHttpClientError(error) && error.response !== undefined) as HttpClientError.HttpClientError | undefined
  if (answered?.response !== undefined) {
    const response = answered.response
    const data = await Effect.runPromise(Effect.orElseSucceed(response.json, () => undefined)) as ApiError['data']
    return new ApiError(response.status, data?.statusMessage ?? response.request.url, data)
  }
  const invalid = failures.find(Schema.isSchemaError)
  if (invalid !== undefined) {
    // What the server would have answered had the request gone out.
    const issues = formatIssues(invalid.issue).issues.map(({ path, message }) => ({ path: (path ?? []).map(String), message }))
    return new ApiError(400, 'Invalid request', { statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid', issues } })
  }
  return Cause.squash(cause)
}

/**
 * A typed client for the knbun API (`Api`, from every domain's `shared/api.ts`) whose
 * methods return Promises, e.g. `apiClient.labels.list({ params: { slug } })`. Every request
 * says which tab sent it (`clientId`, the SSE origin). Requests go to `baseUrl` (the page's
 * origin) with the session cookie, through `fetch` (tests pass the server's handler).
 */
export function makeApiClient(options: { clientId: string, baseUrl?: string, fetch?: typeof globalThis.fetch }): KnbunApiClient {
  const http = Layer.provide(FetchHttpClient.layer, options.fetch === undefined ? Layer.empty : Layer.succeed(FetchHttpClient.Fetch, options.fetch))
  const make = HttpApiClient.make(wireApi(Api), {
    baseUrl: options.baseUrl ?? globalThis.location?.origin,
    transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader(CLIENT_ID_HEADER, options.clientId))
  }).pipe(Effect.provide(http)) as Effect.Effect<unknown>
  const client = Effect.runSync(make) as Record<string, Record<string, (request: unknown) => Effect.Effect<unknown, unknown>>>

  const call = async (method: (request: unknown) => Effect.Effect<unknown, unknown>, request: unknown) => {
    // As `$fetch` did, the body goes out as JSON: undefined fields are left out.
    const sent = request !== null && typeof request === 'object' && 'payload' in request
      ? { ...request, payload: JSON.parse(JSON.stringify(request.payload ?? null)) ?? undefined }
      : request
    const exit = await Effect.runPromiseExit(method(sent))
    if (Exit.isSuccess(exit)) {
      return exit.value
    }
    throw await toApiError(exit.cause)
  }
  return Object.fromEntries(Object.entries(client).map(([group, methods]) => [
    group,
    Object.fromEntries(Object.entries(methods).map(([name, method]) => [name, (request?: unknown) => call(method, request)]))
  ])) as unknown as KnbunApiClient
}

let shared: KnbunApiClient | undefined

/** The app's API client (this tab's client id, same origin), made on first use. */
export function useApiClient(): KnbunApiClient {
  shared ??= makeApiClient({ clientId: tabClientId })
  return shared
}
