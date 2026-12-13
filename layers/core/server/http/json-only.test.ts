import { afterAll, describe, expect, it } from 'vitest'
import { Effect, Layer, Schema } from 'effect'
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { finishApi } from '#layers/core/shared/http'
import { makeApiHandler } from './handler'
import { handleForTest } from './testing'

// Browsers can send cross-site form posts without a CORS preflight; JSON they cannot (JsonBody).

class Forms extends HttpApiGroup.make('forms').add(
  HttpApiEndpoint.post('submit', '/api/forms', { payload: Schema.Struct({ email: Schema.String }), success: Schema.Struct({ email: Schema.String }) }),
  HttpApiEndpoint.post('ping', '/api/forms/ping', { success: Schema.String })
) {}
const FormsApi = finishApi(HttpApi.make('forms').add(Forms))
const handle = makeApiHandler(HttpApiBuilder.layer(FormsApi).pipe(Layer.provide(
  HttpApiBuilder.group(FormsApi, 'forms', handlers => handlers
    .handle('submit', ({ payload }) => Effect.succeed(payload))
    .handle('ping', () => Effect.succeed('pong')))
)))
afterAll(() => handle.dispose())

const post = (path: string, headers: Record<string, string>, body?: string) =>
  handleForTest(handle, new Request(`http://localhost${path}`, { method: 'POST', headers, body }))

describe('JSON-only bodies over HTTP', () => {
  it('accepts application/json', async () => {
    const response = await post('/api/forms', { 'content-type': 'application/json; charset=utf-8' }, '{"email":"a@b.co"}')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ email: 'a@b.co' })
  })

  it.each([
    ['application/x-www-form-urlencoded', 'email=a%40b.co'],
    ['multipart/form-data; boundary=x', '--x--'],
    ['text/plain', '{"email":"a@b.co"}']
  ])('rejects %s with 415', async (contentType, body) => {
    const response = await post('/api/forms', { 'content-type': contentType }, body)
    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ statusCode: 415, data: { code: 'unsupported_media_type' } })
  })

  it('rejects a body endpoint called with no content type', async () => {
    const response = await post('/api/forms', {})
    expect(response.status).toBe(415)
  })

  it('leaves endpoints without a body alone', async () => {
    const response = await post('/api/forms/ping', {})
    expect(response.status).toBe(200)
  })
})
