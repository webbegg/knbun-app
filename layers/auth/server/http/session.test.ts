import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { unsealSession, updateSession } from 'h3'
import { createTestDb } from '#layers/core/server/db/testing'
import { createTestEvent, handleForTest } from '#layers/core/server/http/testing'
import { TEST_SESSION, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { writeSession } from '#layers/auth/server/session/session'

const ada: User = { id: 'u1', email: 'ada@example.com', name: 'Ada' }
const settings = TEST_SESSION

// The whole app, so the session handlers (./session) are served as in Nitro.
let app: App
beforeAll(async () => {
  app = makeTestApp(await createTestDb())
})
afterAll(() => app.dispose())

/** A cookie for Ada, as an old Nitro route would write it (same functions, same settings). */
async function adaCookie() {
  const event = createTestEvent(new Request('http://localhost/api/auth/login', { method: 'POST' }))
  await writeSession(event, settings, { user: ada })
  const cookies = [event.node.res.getHeader('set-cookie')].flat().map(String)
  return cookies.findLast(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))!.split(';')[0]!
}

const call = (method: string, cookie?: string) =>
  handleForTest(app.handle, new Request('http://localhost/api/auth/session', { method, headers: cookie ? { cookie } : {} }))

describe('GET /api/auth/session', () => {
  it('answers {} when signed out', async () => {
    const response = await call('GET')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({})
  })

  it('answers the user written by the old routes\' session functions', async () => {
    const response = await call('GET', await adaCookie())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ user: ada })
  })
})

describe('writeSession', () => {
  it('replaces a previous session: a fresh id, and nothing of the old data kept', async () => {
    const config = { name: 'knbun-session', password: settings.password }
    const before = createTestEvent(new Request('http://localhost/'))
    await updateSession(before, config, { user: { id: 'u2', email: 'eve@example.com', name: 'Eve' }, stale: true })
    const oldCookie = [before.node.res.getHeader('set-cookie')].flat().map(String).at(-1)!.split(';')[0]!
    const old = await unsealSession(before, config, oldCookie.slice('knbun-session='.length))

    const login = createTestEvent(new Request('http://localhost/api/auth/login', { method: 'POST', headers: { cookie: oldCookie } }))
    await writeSession(login, settings, { user: ada })
    const newCookie = [login.node.res.getHeader('set-cookie')].flat().map(String).findLast(c => !c.startsWith('knbun-session=;'))!.split(';')[0]!
    const fresh = await unsealSession(login, config, newCookie.slice('knbun-session='.length))

    expect(fresh.data).toEqual({ user: ada })
    expect(fresh.id).not.toBe(old.id)
  })
})

describe('DELETE /api/auth/session', () => {
  it('signs out: 204, and the cookie is emptied (as h3 clears a session)', async () => {
    const response = await call('DELETE', await adaCookie())
    expect(response.status).toBe(204)
    const emptied = response.headers.getSetCookie().find(c => c.startsWith('knbun-session=;'))
    expect(emptied).toBeDefined()

    const after = await call('GET', 'knbun-session=')
    expect(await after.json()).toEqual({})
  })

  it('is fine without a session', async () => {
    const response = await call('DELETE')
    expect(response.status).toBe(204)
  })
})
