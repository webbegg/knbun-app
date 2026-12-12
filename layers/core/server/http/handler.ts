import { Context, Effect, Layer } from 'effect'
import type { H3Event } from 'h3'
import { HttpMethod, HttpRouter, HttpServer, HttpServerRequest } from 'effect/http'
import { UnsupportedMediaType } from '#layers/core/shared/errors'
import { JsonBody } from '#layers/core/shared/http'
import { CurrentEvent } from './bridge'
import { answerUnhandled, domainErrorResponse } from './errors'

/** See `answerUnhandled`: the last word on every request, for all routes. */
const ErrorMiddleware = HttpRouter.middleware(httpEffect => Effect.catchCause(httpEffect, answerUnhandled), { global: true })

const mediaType = (contentType: string | undefined) => contentType?.split(';')[0]?.trim().toLowerCase()

/** See `JsonBody`: endpoints with a body take only `application/json`, even when it is missing. */
export const JsonBodyLive = Layer.succeed(JsonBody, (httpEffect, { endpoint }) => Effect.gen(function* () {
  if (endpoint.payload.size > 0) {
    const request = yield* HttpServerRequest.HttpServerRequest
    if (HttpMethod.hasBody(request.method as HttpMethod.HttpMethod) && mediaType(request.headers['content-type']) !== 'application/json') {
      return yield* domainErrorResponse(new UnsupportedMediaType({ message: 'Expected an application/json body' }))
    }
  }
  return yield* httpEffect
}))

export type ApiHandler = ((request: Request, event: H3Event) => Promise<Response>) & { dispose: () => Promise<void> }

/**
 * Serves an HttpApi layer as a web handler: `(request, event) => Promise<Response>`, with
 * the h3 event provided as `CurrentEvent`. Cookies the handlers set stay on the event,
 * which h3 merges into the response (see `handleForTest` for tests). Pass the app
 * runtime's `memoMap` so services it already built are shared, not built twice.
 */
export function makeApiHandler<A, E, R>(layer: Layer.Layer<A, E, R>, options: { memoMap?: Layer.MemoMap } = {}): ApiHandler {
  const app = Layer.mergeAll(layer, ErrorMiddleware).pipe(
    Layer.provide(JsonBodyLive),
    Layer.provide(HttpServer.layerServices)
  )
  // The layer's requirements are only known per app; the event is the one per-request service.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { handler, dispose } = HttpRouter.toWebHandler(app as any, { disableLogger: true, memoMap: options.memoMap })
  const handle = (request: Request, event: H3Event) =>
    (handler as (request: Request, context: Context.Context<CurrentEvent>) => Promise<Response>)(request, Context.make(CurrentEvent, event))
  return Object.assign(handle, { dispose })
}
