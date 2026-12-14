import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect, Layer } from 'effect'
import { Tokens } from '#layers/auth/server/domain/ports'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp, sessionCookie, testAppDeps } from '#layers/core/server/testing'
import { makeAppLayer } from '#layers/core/server/app'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { DatabaseUnavailable } from '#layers/core/server/db/service'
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
  it('answers any method but POST with 405, allow: POST and a JSON-RPC error, with a valid token or none', async () => {
    for (const method of ['GET', 'DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
      for (const headers of [bearer(claude.token), {}]) {
        const response = await app.mcp(new Request('http://localhost/mcp', { method, headers }))
        expect(response.status).toBe(405)
        expect(response.headers.get('allow')).toBe('POST')
        expect(await response.json()).toEqual(jsonRpcError('Method not allowed'))
      }
    }
  })

  it('checks the token before anything McpServer checks (Origin, Accept)', async () => {
    expect((await app.mcp(mcpRequest(initializeMessage(), { origin: 'https://evil.example' }))).status).toBe(401)
    expect((await app.mcp(mcpRequest(initializeMessage(), { accept: 'application/json' }))).status).toBe(401)
  })

  it('answers a failure to check the token with 500 and a JSON-RPC error, without www-authenticate', async () => {
    const brokenTokens = Layer.succeed(Tokens, Tokens.of({
      ...unusedTokens,
      findActiveByHash: () => Effect.die(new Error('database is gone: SELECT * FROM api_tokens'))
    }))
    const broken = makeMcpHandler(Layer.mergeAll(makeAppLayer(testAppDeps(db)), brokenTokens))
    try {
      const response = await broken(mcpRequest(initializeMessage(), bearer(claude.token)))
      expect(response.status).toBe(500)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(await response.json()).toEqual(jsonRpcError('Internal error'))
    } finally {
      await broken.dispose()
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

    await revoke(claude)
    await unauthorized(bearer(claude.token))
  })

  it('stops a session at once when its token is revoked (401)', async () => {
    const asClaude = await connectMcp(app.mcp, claude.token)
    await revoke(claude)
    const response = await asClaude.send('tools/call', { name: 'get_workspace', arguments: {} })
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual(jsonRpcError('Invalid or revoked token'))
  })
})

/** Revokes the agent's first (Default) token through the API, as its owner would. */
async function revoke(agent: { id: string }) {
  const [listed] = (await (await callApi(app, 'GET', '/api/workspaces/acme/agents', { as: ana })).json()).filter((a: { id: string }) => a.id === agent.id)
  expect((await callApi(app, 'DELETE', `/api/workspaces/acme/agents/${agent.id}/tokens/${listed.tokens[0].id}`, { as: ana })).status).toBe(204)
}

const unusedTokens = new Proxy({}, { get: () => () => Effect.die(new Error('not used')) }) as typeof Tokens.Service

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
    // The instructions name the document tools too.
    const { instructions } = (await app.mcp(mcpRequest(initializeMessage(9), bearer(claude.token))).then(r => r.json())).result
    expect(instructions).toContain('get_doc')
    expect(instructions).toContain('update_doc')

    const session = { ...bearer(claude.token), 'mcp-session-id': sessionId!, 'mcp-protocol-version': PROTOCOL_VERSION }
    expect((await app.mcp(mcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, session))).status).toBe(202)
    const listed = await app.mcp(mcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session))
    expect(listed.headers.get('content-type')).toBe('application/json')
    expect((await listed.json()).result.tools).toHaveLength(22)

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

  it('speaks each protocol revision of D23, and offers its newest to a client of another one', async () => {
    for (const version of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']) {
      const message = { ...initializeMessage(), params: { ...initializeMessage().params, protocolVersion: version } }
      const response = await app.mcp(mcpRequest(message, bearer(claude.token)))
      expect(response.status).toBe(200)
      expect((await response.json()).result.protocolVersion).toBe(version)
    }
    // MCP negotiation: the server answers with a version it speaks; a 2024-10-07-only client disconnects.
    const old = { ...initializeMessage(), params: { ...initializeMessage().params, protocolVersion: '2024-10-07' } }
    expect((await (await app.mcp(mcpRequest(old, bearer(claude.token)))).json()).result.protocolVersion).toBe('2025-11-25')
  })

  it('refuses initialize inside a session (400, as McpServer does), and the session still works', async () => {
    const asClaude = await connectMcp(app.mcp, claude.token)
    const reopened = await asClaude.send('initialize', initializeMessage().params)
    expect(reopened.status).toBe(400)
    expect(reopened.headers.get('mcp-session-id')).toBeNull()
    expect((await reopened.json()).error).toMatchObject({ code: -32600, message: 'initialize must not include an MCP-Session-Id header' })
    expect((await asClaude.call('get_workspace')).isError).toBe(false)
  })

  it('refuses a batch of JSON-RPC messages, as McpServer does', async () => {
    const asClaude = await connectMcp(app.mcp, claude.token)
    const response = await app.mcp(mcpRequest(
      [{ jsonrpc: '2.0', id: 7, method: 'tools/list' }, { jsonrpc: '2.0', id: 8, method: 'tools/list' }],
      { ...bearer(claude.token), 'mcp-session-id': asClaude.sessionId, 'mcp-protocol-version': PROTOCOL_VERSION }
    ))
    expect(response.status).toBe(400)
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
      small = makeMcpHandler(makeAppLayer(testAppDeps(db)), { maxBindings: 1 })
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

  it('does not count another user\'s refused attempt as a use of the session', async () => {
    const two = makeMcpHandler(makeAppLayer(testAppDeps(db)), { maxBindings: 2 })
    try {
      const first = await connectMcp(two, claude.token)
      const second = await connectMcp(two, claude.token)
      expect((await first.send('tools/list', {}, bearer(gemini.token))).status).toBe(404)
      await connectMcp(two, claude.token)

      // The first is still the least recently used, so it is the one that went.
      const stale = await first.send('tools/list', {})
      expect(stale.status).toBe(404)
      expect(await stale.json()).toEqual(jsonRpcError('Session not found'))
      expect((await second.call('get_workspace')).isError).toBe(false)
    } finally {
      await two.dispose()
    }
  })
})

describe('per-user session cap (D23)', () => {
  let capped: McpHandler
  beforeEach(() => {
    capped = makeMcpHandler(makeAppLayer(testAppDeps(db)), { maxBindings: 3, maxBindingsPerUser: 2 })
  })
  afterEach(() => capped.dispose())

  it.each(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'])('ends only the user\'s own oldest sessions, in McpServer too, so another user\'s session keeps working (%s)', async (protocol) => {
    const asGemini = await connectMcp(capped, gemini.token, protocol)
    const sessions = []
    for (let i = 0; i < 8; i++) {
      sessions.push(await connectMcp(capped, claude.token, protocol))
    }
    for (const stale of sessions.slice(0, 6)) {
      const response = await stale.send('tools/list', {})
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual(jsonRpcError('Session not found'))
    }
    for (const live of sessions.slice(6)) {
      expect((await live.call('get_workspace')).isError).toBe(false)
    }
    // Without the internal DELETE McpServer would hold 9 sessions over its backstop of 6 and evict this idle one.
    expect((await asGemini.call('get_workspace')).isError).toBe(false)
  })

  it('ends in McpServer the sessions a burst of concurrent initializes overshot', async () => {
    let gate: { waiting: number, release: () => void, opened: Promise<void> } | null = null
    // Gemini's 1 + 7 fills McpServer's backstop of 8 exactly; settling trims 5 of Claude's.
    const burst = 7
    const gated = makeMcpHandler(makeAppLayer(testAppDeps(db)), {
      maxBindings: 4,
      maxBindingsPerUser: 2,
      beforeForward: async () => {
        if (gate !== null && ++gate.waiting === burst) {
          gate.release()
        }
        await gate?.opened
      }
    })
    try {
      const asGemini = await connectMcp(gated, gemini.token)
      let release = () => {}
      gate = { waiting: 0, release: () => release(), opened: new Promise<void>((resolve) => {
        release = resolve
      }) }
      const opened = await Promise.all(Array.from({ length: burst }, () => gated(mcpRequest(initializeMessage(), bearer(claude.token)))))
      gate = null
      expect(opened.every(response => response.status === 200)).toBe(true)

      // Gemini's second session drops nothing of ours (3 bindings, bound 4). Had the 5 trimmed
      // only been unbound, McpServer would hold 3 + 5 + 1 > 8 and evict Gemini's idle first one.
      const second = await connectMcp(gated, gemini.token)
      expect((await second.call('get_workspace')).isError).toBe(false)
      expect((await asGemini.call('get_workspace')).isError).toBe(false)
    } finally {
      await gated.dispose()
    }
  })

  it('costs other users nothing when the map is full and McpServer refuses an initialize', async () => {
    const geminis = [await connectMcp(capped, gemini.token), await connectMcp(capped, gemini.token)]
    const asClaude = await connectMcp(capped, claude.token)
    const refused = [
      mcpRequest(initializeMessage(), { ...bearer(claude.token), accept: 'application/json' }),
      // Passes our transport checks; McpServer answers it with a JSON-RPC error and no session.
      mcpRequest({ ...initializeMessage(), params: undefined }, bearer(claude.token))
    ]
    for (const request of refused) {
      const response = await capped(request)
      expect(response.headers.get('mcp-session-id')).toBeNull()
    }
    for (const session of [...geminis, asClaude]) {
      expect((await session.call('get_workspace')).isError).toBe(false)
    }
  })

  it('still answers a client\'s DELETE with 405', async () => {
    const asClaude = await connectMcp(capped, claude.token)
    const response = await capped(new Request('http://localhost/mcp', {
      method: 'DELETE', headers: { ...bearer(claude.token), 'mcp-session-id': asClaude.sessionId }
    }))
    expect(response.status).toBe(405)
    expect((await asClaude.call('get_workspace')).isError).toBe(false)
  })
})

describe('limits', () => {
  const limited = (limits: Parameters<typeof makeMcpHandler>[1]) => makeMcpHandler(makeAppLayer(testAppDeps(db)), limits)
  const bigBody = (size: number) => ({ ...initializeMessage(), padding: 'x'.repeat(size) })

  it('refuses a body over the limit with 413, by its content-length before the token is checked', async () => {
    const small = limited({ maxBodyBytes: 512 })
    try {
      const body = JSON.stringify(bigBody(1024))
      const response = await small(new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
        body
      }))
      expect(response.status).toBe(413)
      expect(await response.json()).toEqual(jsonRpcError('Request body too large'))
    } finally {
      await small.dispose()
    }
  })

  it('reads no body for a request without a valid token (401)', async () => {
    const small = limited({ maxBodyBytes: 512 })
    try {
      let pulled = 0
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled++
          controller.enqueue(new Uint8Array(100))
        }
      })
      const response = await small(new Request('http://localhost/mcp', { method: 'POST', body: stream, duplex: 'half' } as RequestInit))
      expect(response.status).toBe(401)
      expect(pulled).toBeLessThanOrEqual(1)
    } finally {
      await small.dispose()
    }
  })

  it('accepts a body of exactly the limit, and caps a garbled content-length while streaming', async () => {
    const message = JSON.stringify(initializeMessage())
    const exact = limited({ maxBodyBytes: message.length })
    try {
      expect((await exact(mcpRequest(initializeMessage(), bearer(claude.token)))).status).toBe(200)
      const garbled = await exact(new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', 'content-length': '-1', ...bearer(claude.token) },
        body: `${message} `
      }))
      expect(garbled.status).toBe(413)
    } finally {
      await exact.dispose()
    }
  })

  it('refuses a streamed body that grows past the limit with 413', async () => {
    const small = limited({ maxBodyBytes: 512 })
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(bigBody(1024)))
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let at = 0; at < bytes.length; at += 100) {
            controller.enqueue(bytes.slice(at, at + 100))
          }
          controller.close()
        }
      })
      const response = await small(new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', ...bearer(claude.token) },
        body: stream,
        duplex: 'half'
      } as RequestInit))
      expect(response.status).toBe(413)
      // A body under the limit still opens a session.
      expect((await connectMcp(small, claude.token)).sessionId).toBeTruthy()
    } finally {
      await small.dispose()
    }
  })

  it('limits the requests of one user with 429 and retry-after, leaving other users alone', async () => {
    // connectMcp sends 2 (initialize, initialized); one more is allowed.
    const few = limited({ requestsPerUser: { max: 3, windowMs: 60_000 } })
    try {
      const asClaude = await connectMcp(few, claude.token)
      expect((await asClaude.send('tools/list', {})).status).toBe(200)
      const refused = await asClaude.send('tools/list', {})
      expect(refused.status).toBe(429)
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
      expect(await refused.json()).toEqual(jsonRpcError('Too many requests'))
      expect((await connectMcp(few, gemini.token)).sessionId).toBeTruthy()
    } finally {
      await few.dispose()
    }
  })

  it('limits failed token checks per address with 429, never a valid token from it', async () => {
    const strict = limited({ authFailuresPerIp: { max: 2, windowMs: 60_000 } })
    try {
      const from = (ip: string, token: string) => strict(mcpRequest(initializeMessage(), bearer(token)), { ip })
      for (let i = 0; i < 4; i++) {
        expect((await from('203.0.113.7', claude.token)).status).toBe(200)
      }
      expect((await from('203.0.113.7', 'knbun_guess-1')).status).toBe(401)
      expect((await from('203.0.113.7', 'knbun_guess-2')).status).toBe(401)
      const refused = await from('203.0.113.7', 'knbun_guess-3')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('retry-after')).not.toBeNull()
      // The agents behind that address still get in; other addresses still get their 401.
      expect((await from('203.0.113.7', claude.token)).status).toBe(200)
      expect((await from('198.51.100.1', 'knbun_guess-4')).status).toBe(401)
    } finally {
      await strict.dispose()
    }
  })

  it('answers an unavailable database with 503 and retry-after', async () => {
    const down = Layer.succeed(Tokens, Tokens.of({
      ...unusedTokens,
      findActiveByHash: () => Effect.die(new DatabaseUnavailable(4))
    }))
    const broken = makeMcpHandler(Layer.mergeAll(makeAppLayer(testAppDeps(db)), down))
    try {
      const response = await broken(mcpRequest(initializeMessage(), bearer(claude.token)))
      expect(response.status).toBe(503)
      expect(response.headers.get('retry-after')).toBe('4')
      expect(await response.json()).toEqual(jsonRpcError('Service unavailable'))
    } finally {
      await broken.dispose()
    }
  })
})

describe('transport changes accepted in D23', () => {
  it('needs Accept to list JSON and SSE (406), and refuses a request with an Origin header (403)', async () => {
    const jsonOnly = await app.mcp(mcpRequest(initializeMessage(), { ...bearer(claude.token), accept: 'application/json' }))
    expect(jsonOnly.status).toBe(406)
    const browser = await app.mcp(mcpRequest(initializeMessage(), { ...bearer(claude.token), origin: 'https://evil.example' }))
    expect(browser.status).toBe(403)
  })

  it('answers invalid tool arguments with a JSON-RPC error on 2025-06-18, and a tool error on 2025-11-25', async () => {
    const asClaude = await connectMcp(app.mcp, claude.token)
    const response = await asClaude.send('tools/call', { name: 'get_issue', arguments: { identifier: 12 } })
    expect((await response.json()).error).toMatchObject({ code: -32602 })

    const opened = await app.mcp(mcpRequest({ ...initializeMessage(), params: { ...initializeMessage().params, protocolVersion: '2025-11-25' } }, bearer(claude.token)))
    const session = { ...bearer(claude.token), 'mcp-session-id': opened.headers.get('mcp-session-id')!, 'mcp-protocol-version': '2025-11-25' }
    await app.mcp(mcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, session))
    const newer = await app.mcp(mcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_issue', arguments: { identifier: 12 } } }, session))
    expect((await newer.json()).result).toMatchObject({ isError: true })
  })
})
