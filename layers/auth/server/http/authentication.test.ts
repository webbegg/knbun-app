import { afterAll, describe, expect, it } from 'vitest'
import { Effect, Layer } from 'effect'
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { CurrentEvent, finishApi } from '#layers/core/shared/http'
import { makeApiHandler } from '#layers/core/server/http/handler'
import { handleForTest } from '#layers/core/server/http/testing'
import { Authentication, CurrentUser, SessionUser } from '#layers/auth/shared/session'
import type { User } from '#layers/auth/shared/session'
import { SessionConfig, sessionSettings } from '#layers/auth/server/session/config'
import { SessionStore } from '#layers/auth/server/session/session'
import { AuthenticationLive } from './authentication'

const ada: User = { id: 'u1', email: 'ada@example.com', name: 'Ada', emailVerified: true }
const PASSWORD = 'a-test-password-that-is-long-enough!'

// Test-only endpoints: one behind Authentication, one that signs Ada in.
class Probe extends HttpApiGroup.make('probe')
  .add(HttpApiEndpoint.get('me', '/api/test/me', { success: SessionUser }).middleware(Authentication))
  .add(HttpApiEndpoint.post('login', '/api/test/login', { success: HttpApiSchema.NoContent })) {}
const ProbeApi = finishApi(HttpApi.make('probe').add(Probe))

const makeHandler = (secure: boolean) => makeApiHandler(HttpApiBuilder.layer(ProbeApi).pipe(
  Layer.provide(HttpApiBuilder.group(ProbeApi, 'probe', Effect.fn(function* (handlers) {
    const store = yield* SessionStore
    return handlers
      .handle('me', () => Effect.gen(function* () {
        return yield* CurrentUser
      }))
      .handle('login', () => Effect.gen(function* () {
        yield* store.write(yield* CurrentEvent, { user: ada })
      }))
  }))),
  Layer.provide(AuthenticationLive),
  Layer.provide(SessionStore.layer),
  Layer.provide(SessionConfig.layer({ password: PASSWORD, secure }))
))

const handle = makeHandler(true)
const devHandle = makeHandler(false)
afterAll(async () => {
  await handle.dispose()
  await devHandle.dispose()
})

const request = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init)

/** The session cookie a sign-in sets: its `name=value` and its attributes. */
async function signIn(on = handle) {
  const response = await handleForTest(on, request('/api/test/login', { method: 'POST' }))
  expect(response.status).toBe(204)
  const cookies = response.headers.getSetCookie().filter(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))
  expect(cookies).toHaveLength(1)
  const [pair, ...attributes] = cookies[0]!.split(';').map(part => part.trim())
  return { pair: pair!, attributes: attributes.map(a => a.toLowerCase()) }
}

describe('cookie authentication', () => {
  it('rejects a request without a session', async () => {
    const response = await handleForTest(handle, request('/api/test/me'))
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ statusCode: 401, data: { code: 'unauthorized' } })
  })

  it('never accepts a bearer token in place of the cookie', async () => {
    const response = await handleForTest(handle, request('/api/test/me', { headers: { authorization: 'Bearer knbun_abc' } }))
    expect(response.status).toBe(401)
  })

  it('never accepts the sealed session in a header, only in the cookie', async () => {
    const { pair } = await signIn()
    const sealed = pair.slice('knbun-session='.length)
    const response = await handleForTest(handle, request('/api/test/me', { headers: { 'x-knbun-session-session': sealed } }))
    expect(response.status).toBe(401)
  })

  it('serves the signed-in user with a valid cookie', async () => {
    const { pair } = await signIn()
    const response = await handleForTest(handle, request('/api/test/me', { headers: { cookie: pair } }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(ada)
  })

  it('rejects a cookie sealed with another password', async () => {
    const { pair } = await signIn()
    const other = makeApiHandler(HttpApiBuilder.layer(ProbeApi).pipe(
      Layer.provide(HttpApiBuilder.group(ProbeApi, 'probe', handlers => handlers
        .handle('me', () => Effect.gen(function* () {
          return yield* CurrentUser
        }))
        .handle('login', () => Effect.void))),
      Layer.provide(AuthenticationLive),
      Layer.provide(SessionStore.layer),
      Layer.provide(SessionConfig.layer({ password: 'another-password-also-32-chars-long', secure: true }))
    ))
    const response = await handleForTest(other, request('/api/test/me', { headers: { cookie: pair } }))
    expect(response.status).toBe(401)
    await other.dispose()
  })

  it('sets an httpOnly, lax, browser-session cookie, Secure outside dev', async () => {
    const { attributes } = await signIn()
    expect(attributes).toEqual(expect.arrayContaining(['httponly', 'samesite=lax', 'path=/', 'secure']))
    expect(attributes.some(a => a.startsWith('max-age') || a.startsWith('expires'))).toBe(false)

    const dev = await signIn(devHandle)
    expect(dev.attributes).not.toContain('secure')
  })
})

describe('session settings', () => {
  it('rejects a missing or short password', () => {
    expect(() => sessionSettings({ password: undefined, secure: true })).toThrow(/NUXT_SESSION_PASSWORD/)
    expect(() => sessionSettings({ password: 'x'.repeat(31), secure: true })).toThrow(/at least 32/)
    expect(sessionSettings({ password: 'x'.repeat(32), secure: false })).toEqual({ password: 'x'.repeat(32), secure: false })
  })
})
