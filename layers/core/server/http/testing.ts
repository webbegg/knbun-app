import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { createEvent } from 'h3'
import type { H3Event } from 'h3'
import type { ApiHandler } from './handler'

/** An h3 event for `request`, without a server: its headers (cookies) and a client address. */
export function createTestEvent(request: Request, { remoteAddress = '203.0.113.1' }: { remoteAddress?: string } = {}): H3Event {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', { value: remoteAddress })
  const req = new IncomingMessage(socket)
  const url = new URL(request.url)
  req.method = request.method
  req.url = url.pathname + url.search
  req.headers = { host: url.host, ...Object.fromEntries(request.headers) }
  return createEvent(req, new ServerResponse(req))
}

/**
 * Calls `handle` the way the Nitro route does, then copies the cookies the handlers set on
 * the event onto the response, so a test reads one place. (In Nitro, h3 sends both.)
 */
export async function handleForTest(handle: ApiHandler, request: Request, options: { remoteAddress?: string } = {}): Promise<Response> {
  const event = createTestEvent(request, options)
  const response = await handle(request, event)
  const cookies = event.node.res.getHeader('set-cookie')
  if (!cookies) {
    return response
  }
  const headers = new Headers(response.headers)
  for (const cookie of Array.isArray(cookies) ? cookies : [String(cookies)]) {
    headers.append('set-cookie', cookie)
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
