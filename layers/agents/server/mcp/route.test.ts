import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp, sessionCookie, testAppDeps } from '#layers/core/server/testing'
import { makeAppLayer } from '#layers/core/server/app'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { makeMcpHandler } from './handler'
import type { McpHandler } from './handler'
import { connectMcp, initializeMessage, mcpRequest, PROTOCOL_VERSION } from './testing'

// The /mcp transport (S6, D23): what makeMcpHandler answers before and around McpServer.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let db: Db
let app: App
let claude: { id: string, token: string }
let gemini: { id: string, token: string }

/** Ana's agent Claude in Acme, Bob's agent Gemini in Beta: two users who share nothing. */
beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  app = makeTestApp(db)
  const agentOf = async (owner: User, workspace: string, name: string) => {
    await callApi(app, 'POST', '/api/workspaces', { as: owner, body: { name: workspace } })
    const { agent, token } = await (await callApi(app, 'POST', `/api/workspaces/${workspace.toLowerCase()}/agents`, { as: owner, body: { name } })).json()
    return { id: agent.id as string, token: token as string }
  }
  claude = await agentOf(ana, 'Acme', 'Claude')
  gemini = await agentOf(bob, 'Beta', 'Gemini')
})
afterEach(() => app.dispose())

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const jsonRpcError = (message: string) => ({ jsonrpc: '2.0', error: { code: -32001, message }, id: null })

describe('before McpServer', () => {
  it('answers any method but POST with 405, allow: POST and a JSON-RPC error, even with a valid token', async () => {
    for (const method of ['GET', 'DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
      const response = await app.mcp(new Request('http://localhost/mcp', { method, headers: bearer(claude.token) }))
      expect(response.status).toBe(405)
      expect(response.headers.get('allow')).toBe('POST')
      expect(await response.json()).toEqual(jsonRpcError('Method not allowed'))
    }
  })

  it('answers a missing, cookie-only, malformed or revoked token with 401 and www-authenticate', async () => {
    const unauthorized = async (headers: Record<string, string>) => {
      const response = await app.mcp(mcpRequest(initializeMessage(), headers))
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer realm="knbun"')
      expect(await response.json()).toEqual(jsonRpcError('Invalid or revoked token'))
    }
    await unauthorized({})
    await unauthorized({ cookie: await sessionCookie(ana) })
    await unauthorized({ authorization: claude.token })
    await unauthorized(bearer('knbun_not-a-real-token'))

    const { agents: [agent] } = { agents: await (await callApi(app, 'GET', '/api/workspaces/acme/agents', { as: ana })).json() }
    await callApi(app, 'DELETE', `/api/workspaces/acme/agents/${claude.id}/tokens/${agent.tokens[0].id}`, { as: ana })
    await unauthorized(bearer(claude.token))
  })
})

describe('sessions', () => {
  it('opens a session on initialize, then lists and calls tools in it, all as JSON', async () => {
    const opened = await app.mcp(mcpRequest(initializeMessage(), bearer(claude.token)))
    expect(opened.status).toBe(200)
    expect(opened.headers.get('content-type')).toBe('application/json')
    const sessionId = opened.headers.get('mcp-session-id')
    expect(sessionId).toEqual(expect.any(String))
    expect(await opened.json()).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: PROTOCOL_VERSION, serverInfo: { name: 'knbun', version: '1.0.0' }, instructions: expect.stringContaining('knbun is an issue tracker') }
    })

    const session = { ...bearer(claude.token), 'mcp-session-id': sessionId!, 'mcp-protocol-version': PROTOCOL_VERSION }
    expect((await app.mcp(mcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, session))).status).toBe(202)
    const listed = await app.mcp(mcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session))
    expect(listed.headers.get('content-type')).toBe('application/json')
    expect((await listed.json()).result.tools).toHaveLength(11)

    const called = await app.mcp(mcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_workspace', arguments: {} } }, session))
    expect(called.status).toBe(200)
    expect(called.headers.get('content-type')).toBe('application/json')
    const { result } = await called.json()
    expect(result.isError).toBe(false)
    expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining('\n  "workspace": "Acme"') }])
  })

  it('serves concurrent calls of different users each as their own token\'s user', async () => {
    const [asClaude, asGemini] = await Promise.all([connectMcp(app.mcp, claude.token), connectMcp(app.mcp, gemini.token)])
    const calls = Array.from({ length: 10 }, (_, i) => i % 2 === 0
      ? asClaude.call('get_workspace').then(r => ['Claude', r.json()])
      : asGemini.call('get_workspace').then(r => ['Gemini', r.json()]))
    for (const [caller, workspace] of await Promise.all(calls)) {
      expect(workspace).toMatchObject(caller === 'Claude' ? { workspace: 'Acme', you: 'Claude' } : { workspace: 'Beta', you: 'Gemini' })
    }
  })

  it('refuses another user\'s token in a session with 404, running nothing', async () => {
    const asClaude = await connectMcp(app.mcp, claude.token)
    const hijack = await asClaude.send('tools/call', { name: 'create_issue', arguments: { title: 'Not mine' } }, bearer(gemini.token))
    expect(hijack.status).toBe(404)
    expect(await hijack.json()).toEqual(jsonRpcError('Session not found'))
    const cancel = await app.mcp(mcpRequest({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } },
      { ...bearer(gemini.token), 'mcp-session-id': asClaude.sessionId, 'mcp-protocol-version': PROTOCOL_VERSION }))
    expect(cancel.status).toBe(404)

    expect((await asClaude.call('list_issues', { include_closed: true })).json()).toMatchObject({ total: 0 })
    const asGemini = await connectMcp(app.mcp, gemini.token)
    expect((await asGemini.call('list_issues', { include_closed: true })).json()).toMatchObject({ total: 0 })
  })

  it('refuses a session id with no owner with 404', async () => {
    const response = await app.mcp(mcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { ...bearer(claude.token), 'mcp-session-id': 'made-up', 'mcp-protocol-version': PROTOCOL_VERSION }))
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual(jsonRpcError('Session not found'))
  })

  describe('with a bound of one session', () => {
    let small: McpHandler
    beforeEach(() => {
      small = makeMcpHandler(makeAppLayer(testAppDeps(db)), { maxSessions: 1 })
    })
    afterEach(() => small.dispose())

    it('ends the least recently used session when a new one opens: its id gets 404 and runs nothing', async () => {
      const first = await connectMcp(small, claude.token)
      const second = await connectMcp(small, claude.token)

      const stale = await first.send('tools/call', { name: 'create_issue', arguments: { title: 'Too late' } })
      expect(stale.status).toBe(404)
      expect(await stale.json()).toEqual(jsonRpcError('Session not found'))
      expect((await second.call('list_issues', { include_closed: true })).json()).toMatchObject({ total: 0 })
    })
  })
})

describe('transport changes accepted in D23', () => {
  it('needs Accept to list JSON and SSE (406), and refuses a request with an Origin header (403)', async () => {
    const jsonOnly = await app.mcp(mcpRequest(initializeMessage(), { ...bearer(claude.token), accept: 'application/json' }))
    expect(jsonOnly.status).toBe(406)
    const browser = await app.mcp(mcpRequest(initializeMessage(), { ...bearer(claude.token), origin: 'https://evil.example' }))
    expect(browser.status).toBe(403)
  })

  it('answers invalid tool arguments with a JSON-RPC error on 2025-06-18', async () => {
    const asClaude = await connectMcp(app.mcp, claude.token)
    const response = await asClaude.send('tools/call', { name: 'get_issue', arguments: { identifier: 12 } })
    expect((await response.json()).error).toMatchObject({ code: -32602 })
  })
})
