import { Context } from 'effect'
import { getRequestURL, getRequestWebStream } from 'h3'
import type { H3Event } from 'h3'
import type { ApiHandler } from './handler'

/** The Nitro request being served, for the services that still need h3 (session cookie, client IP). */
export class CurrentEvent extends Context.Service<CurrentEvent, H3Event>()('knbun/core/CurrentEvent') {}

/**
 * Turns a Nitro request into the web `Request` the Effect handler takes, and its `Response`
 * back into one h3 can send, tying both to the client connection: when the client goes
 * away mid-response, the request is aborted and the body cancelled, so streams (SSE) run
 * their finalizers. Either one is enough today (Effect cancels the body when the request
 * aborts); both are kept so neither an Effect upgrade nor a handler still running can leak.
 * h3 pipes the body with `pipeTo`, which locks it, so the cancel goes through a reader held here.
 */
export function bridgeRequest(event: H3Event): { request: Request, respond: (response: Response) => Response } {
  const res = event.node.res
  const aborter = new AbortController()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let disconnected = false

  // `res` 'close' before the response finished means the client disconnected. Never
  // listen on `req` 'close': Node fires it as soon as the request body has been read.
  res.once('close', () => {
    if (!res.writableFinished) {
      disconnected = true
      aborter.abort()
      reader?.cancel().catch(() => {})
    }
  })

  const request = new Request(getRequestURL(event), {
    method: event.method,
    headers: event.headers,
    body: getRequestWebStream(event),
    signal: aborter.signal,
    // @ts-expect-error Undici option, needed for a streamed body
    duplex: 'half'
  })

  function respond(response: Response): Response {
    if (!response.body) {
      return response
    }
    const held = response.body.getReader()
    reader = held
    if (disconnected) {
      held.cancel().catch(() => {})
    }
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await held.read()
        if (done) {
          controller.close()
        } else {
          controller.enqueue(value)
        }
      },
      cancel: reason => held.cancel(reason)
    })
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
  }

  return { request, respond }
}

/** Serves one Nitro request with an Effect API handler. */
export async function serveApi(event: H3Event, handle: ApiHandler): Promise<Response> {
  const { request, respond } = bridgeRequest(event)
  return respond(await handle(request, event))
}
