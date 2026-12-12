import { request as httpRequest, createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Effect, Layer, Schema, Stream } from 'effect'
import { HttpServerResponse } from 'effect/http'
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { createApp, eventHandler, toNodeListener } from 'h3'
import { finishApi } from '#layers/core/shared/http'
import { makeApiHandler } from './handler'
import { serveApi } from './bridge'

let finalized = 0

class Bridge extends HttpApiGroup.make('bridge').add(
  HttpApiEndpoint.get('stream', '/api/stream', { success: Schema.String }),
  HttpApiEndpoint.post('slow', '/api/slow', { payload: Schema.Struct({ name: Schema.String }), success: Schema.Struct({ greeting: Schema.String }) })
) {}
const BridgeApi = finishApi(HttpApi.make('bridge').add(Bridge))

const handle = makeApiHandler(HttpApiBuilder.layer(BridgeApi).pipe(Layer.provide(
  HttpApiBuilder.group(BridgeApi, 'bridge', handlers => handlers
    // A stream that never ends on its own, like SSE.
    .handle('stream', () => Effect.succeed(HttpServerResponse.stream(
      Stream.concat(Stream.make(new TextEncoder().encode('data: hello\n\n')), Stream.never).pipe(
        Stream.ensuring(Effect.sync(() => {
          finalized += 1
        }))
      ),
      { contentType: 'text/event-stream' }
    )))
    // Still working after the body has been read: Node has already fired `req` 'close'.
    .handle('slow', ({ payload }) => Effect.as(Effect.sleep('50 millis'), { greeting: `Hello ${payload.name}` })))
)))

let server: Server
let port: number

beforeAll(async () => {
  const app = createApp()
  app.use(eventHandler(event => serveApi(event, handle)))
  server = createServer(toNodeListener(app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await handle.dispose()
  await new Promise(resolve => server.close(resolve))
})

describe('bridgeRequest on a real server', () => {
  it('runs a stream body\'s finalizer when the client disconnects', async () => {
    const before = finalized
    await new Promise<void>((resolve, reject) => {
      const req = httpRequest({ port, host: '127.0.0.1', path: '/api/stream' }, (res) => {
        res.once('data', () => {
          // Got the first event: now go away, as a closed tab does.
          req.destroy()
          resolve()
        })
      })
      req.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') reject(error)
      })
      req.end()
    })
    await vi.waitFor(() => expect(finalized).toBe(before + 1), { timeout: 2000 })
  })

  it('lets a POST finish normally after its body has been read', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/slow`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ada' })
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ greeting: 'Hello Ada' })
  })
})
