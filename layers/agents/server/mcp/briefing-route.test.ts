import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { agentSessions } from '../db/schema'
import { createRateLimiter } from '#layers/core/server/http/rate-limit'
import { serveBriefing } from './briefing-route'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }

describe('GET /agent/briefing (S8)', () => {
  let app: App
  let db: Db
  let agentId: string
  let agentToken: string
  let identifier: string

  const json = async (response: Response) => response.json()
  const api = async (method: string, path: string, body?: object) => callApi(app, method, `/api/workspaces/acme${path}`, { as: ana, body })
  const get = (query: string, headers: Record<string, string> = {}, method = 'GET') =>
    serveBriefing(app.runtime, new Request(`http://localhost/agent/briefing${query}`, { method, headers }), { ip: '10.0.0.1' })
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

  afterEach(() => app.dispose())

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x', emailVerifiedAt: new Date() })
    app = makeTestApp(db)
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })
    const agent = await json(await api('POST', '/agents', { name: 'Claude' }))
    agentId = agent.agent.id
    agentToken = agent.token
    identifier = (await json(await api('POST', '/teams/ACM/issues', { title: 'Write the welcome email' }))).identifier
  })

  it('returns the briefing as Markdown for an agent token', async () => {
    const response = await get(`?issue=${identifier.toLowerCase()}`, bearer(agentToken))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^text\/markdown/)
    expect(await response.text()).toContain(`# Briefing: ${identifier}`)
  })

  it('needs a valid token, a GET, no browser origin, and an issue it can see', async () => {
    expect((await get(`?issue=${identifier}`)).status).toBe(401)
    expect((await get(`?issue=${identifier}`, bearer('knbun_nope'))).status).toBe(401)
    expect((await get(`?issue=${identifier}`, { ...bearer(agentToken), origin: 'https://evil.example' })).status).toBe(403)
    expect((await get(`?issue=${identifier}`, bearer(agentToken), 'POST')).status).toBe(405)
    expect((await get('', bearer(agentToken))).status).toBe(400)
    expect((await get('?issue=ZZZ-9', bearer(agentToken))).status).toBe(404)
  })

  it('limits failed token checks per address, like /mcp', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) {
      statuses.push((await get(`?issue=${identifier}`, bearer(`knbun_wrong${i}`))).status)
    }
    expect(statuses.slice(0, 30).every(s => s === 401)).toBe(true)
    expect(statuses[30]).toBe(429)
    // A valid token from the same address still gets in.
    expect((await get(`?issue=${identifier}`, bearer(agentToken))).status).toBe(200)
  })

  it('counts requests against the user\'s /mcp budget, answering 429 with retry-after', async () => {
    // One limiter per name, as the app's registry keeps them; the request budget lowered to 2.
    const limiters = new Map<string, ReturnType<typeof createRateLimiter>>()
    const limited = makeTestApp(db, {
      rateLimiter: (name, options) => limiters.get(name)
        ?? limiters.set(name, createRateLimiter(name === 'mcp-requests' ? { max: 2, windowMs: 60_000 } : options)).get(name)!
    })
    try {
      const request = () => serveBriefing(limited.runtime, new Request(`http://localhost/agent/briefing?issue=${identifier}`, { headers: bearer(agentToken) }))
      expect([(await request()).status, (await request()).status]).toEqual([200, 200])
      const refused = await request()
      expect(refused.status).toBe(429)
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    } finally {
      await limited.dispose()
    }
  })

  it('names the session tools for a session token, and refuses an ended or stale session with 401', async () => {
    const opened = await json(await api('POST', '/sessions', { target: { issue: identifier }, agentId, tool: 'claude-code' }))
    const ok = await get(`?issue=${identifier}`, bearer(opened.token))
    expect(ok.status).toBe(200)
    expect(await ok.text()).toContain('complete_session')

    await db.update(agentSessions).set({ lastCallAt: Date.now() - 5 * 60 * 60 * 1000 }).where(eq(agentSessions.id, opened.session.id))
    expect((await get(`?issue=${identifier}`, bearer(opened.token))).status).toBe(401)
    expect((await db.select().from(agentSessions).where(eq(agentSessions.id, opened.session.id)))[0]!.state).toBe('stale')

    const completed = await json(await api('POST', '/sessions', { target: { issue: identifier }, agentId, tool: 'claude-code' }))
    await api('POST', `/sessions/${completed.session.id}/revoke`)
    expect((await get(`?issue=${identifier}`, bearer(completed.token))).status).toBe(401)
  })
})
