import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import { callApi, makeTestApp, setSessionCookie } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'

// The session a sign-in writes on the h3 event reaches the client, and works on the next request.

let app: App
beforeAll(async () => {
  app = makeTestApp(await createTestDb())
  await callApi(app, 'POST', '/api/auth/signup', { body: { email: 'ana@example.com', name: 'Ana', password: 'correct horse' } })
})
afterAll(() => app.dispose())

describe('login through the catch-all handler', () => {
  it('returns a session cookie that a follow-up request is signed in with', async () => {
    const response = await callApi(app, 'POST', '/api/auth/login', { body: { email: 'ana@example.com', password: 'correct horse' } })
    const cookie = setSessionCookie(response)

    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie().find(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))).toMatch(/HttpOnly.*SameSite=Lax|SameSite=Lax.*HttpOnly/i)
    expect(cookie).toBeDefined()
    expect((await callApi(app, 'GET', '/api/workspaces', { cookie })).status).toBe(200)
    expect((await callApi(app, 'GET', '/api/workspaces')).status).toBe(401)
  })

  // The login-CSRF defence (S10): a cross-site form or text/plain post never reaches the handler.
  it.each([
    ['text/plain', '{"email":"ana@example.com","password":"correct horse"}'],
    ['application/x-www-form-urlencoded', 'email=ana%40example.com&password=correct+horse']
  ])('answers 415 to a %s login, and sets no session', async (contentType, body) => {
    const response = await callApi(app, 'POST', '/api/auth/login', { body, headers: { 'content-type': contentType } })

    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ data: { code: 'unsupported_media_type' } })
    expect(setSessionCookie(response)).toBeUndefined()
  })
})
