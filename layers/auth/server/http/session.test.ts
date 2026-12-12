import { afterAll, describe, expect, it } from 'vitest'
import { Layer } from 'effect'
import { unsealSession, updateSession } from 'h3'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { makeApiHandler } from '#layers/core/server/http/handler'
import { createTestEvent, handleForTest } from '#layers/core/server/http/testing'
import type { User } from '#layers/auth/shared/session'
import { SessionConfig, sessionSettings } from '#layers/auth/server/session/config'
import { SessionStore, writeSession } from '#layers/auth/server/session/session'
import { SessionHandlers } from './session'

const ada: User = { id: 'u1', email: 'ada@example.com', name: 'Ada' }
const settings = sessionSettings({ password: 'a-test-password-that-is-long-enough!', secure: true })

const handle = makeApiHandler(HttpApiBuilder.layer(Api).pipe(
  Layer.provide(SessionHandlers),
  Layer.provide(SessionStore.layer),
  Layer.provide(SessionConfig.layer(settings))
))
afterAll(() => handle.dispose())

/** A cookie for Ada, as an old Nitro route would write it (same functions, same settings). */
async function adaCookie() {
  const event = createTestEvent(new Request('http://localhost/api/auth/login', { method: 'POST' }))
  await writeSession(event, settings, { user: ada })
  const cookies = [event.node.res.getHeader('set-cookie')].flat().map(String)
  return cookies.findLast(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))!.split(';')[0]!
}

const call = (method: string, cookie?: string) =>
  handleForTest(handle, new Request('http://localhost/api/auth/session', { method, headers: cookie ? { cookie } : {} }))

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
