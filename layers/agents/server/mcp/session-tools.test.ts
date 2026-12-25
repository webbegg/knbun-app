import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { apiTokens, users } from '#layers/auth/server/db/schema'
import { agentSessions } from '../db/schema'
import { connectMcp, initializeMessage, mcpRequest } from './testing'
import { SessionTools } from './session-tools'
import { SESSION_TOOL_NAMES } from '../../shared/launch'
import { EVALUATION_SESSION_TOOLS, SERVER_SESSION_TOOLS, serverSessionTools } from '../../shared/sessions'
import { outOfScopeCall, scopedToolList } from './handler'
import type { ServerSessionKind } from '../../shared/sessions'
import { issueSessionToken } from '#layers/auth/server/usecases/tokens'
import { createSessionRepository } from '../infrastructure/session-repository'
import { AllTools } from './server'

// The launch commands pre-approve exactly these names; a session tool missing from the list
// would prompt, and a name that isn't a session tool would run unasked.
describe('SESSION_TOOL_NAMES', () => {
  it('is exactly the session toolkit', () => {
    expect([...SESSION_TOOL_NAMES].sort()).toEqual(Object.keys(SessionTools.tools).sort())
  })
})

describe('SERVER_SESSION_TOOLS (M3 D4)', () => {
  it('names only tools /mcp has, and no write but create_doc and add_card (boards phase 2 D10)', () => {
    const all = Object.keys(AllTools.tools)
    expect(SERVER_SESSION_TOOLS.every(name => all.includes(name))).toBe(true)
    expect(SERVER_SESSION_TOOLS).not.toContain('complete_session')
    // read_board reads.
    expect(SERVER_SESSION_TOOLS.filter(name => !/^(get|list|search|read)_/.test(name)).sort()).toEqual(['add_card', 'attach_artifact', 'create_doc', 'post_session_activity'])
  })
})

describe('per-kind tool lists (M4 S4, D23)', () => {
  it('pins both lists: M3\'s, and an evaluation\'s with the idea tools (S9\'s two reply tools included)', () => {
    expect([...SERVER_SESSION_TOOLS]).toEqual([
      'get_workspace', 'get_issue', 'list_issues', 'get_project', 'get_briefing', 'list_docs', 'get_doc', 'search_docs',
      'list_boards', 'read_board', 'search_cards',
      'get_session_context', 'post_session_activity', 'attach_artifact', 'create_doc', 'add_card'
    ])
    expect([...EVALUATION_SESSION_TOOLS]).toEqual([...SERVER_SESSION_TOOLS, 'search_ideas', 'submit_proposals', 'revise_proposal', 'settle_proposal'])
    expect(serverSessionTools('chat')).toEqual(SERVER_SESSION_TOOLS)
    expect(serverSessionTools('research')).toEqual([...SERVER_SESSION_TOOLS, 'propose_description'])
    expect(serverSessionTools('evaluation')).toEqual(EVALUATION_SESSION_TOOLS)
    expect(serverSessionTools('coding')).toEqual(SERVER_SESSION_TOOLS.filter(name => name !== 'create_doc' && name !== 'add_card'))
  })

  it('names only tools /mcp has, and never capture_idea', () => {
    const all = Object.keys(AllTools.tools)
    expect(EVALUATION_SESSION_TOOLS.every(name => all.includes(name))).toBe(true)
    expect(EVALUATION_SESSION_TOOLS).not.toContain('capture_idea')
    expect(EVALUATION_SESSION_TOOLS).not.toContain('complete_session')
  })

  const call = (name: string) => new Request('http://localhost/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: {} } })
  })

  it('outOfScopeCall names the writes the session kind has (boards phase 2 review)', async () => {
    const refusal = async (kind: Parameters<typeof outOfScopeCall>[1]) => JSON.parse(await (await outOfScopeCall(call('update_issue'), kind))!.text()).result.content[0].text as string
    expect(await refusal('chat')).toContain('create documents and add cards to boards')
    const coding = await refusal('coding')
    expect(coding).not.toContain('create documents')
    expect(coding).not.toContain('add cards')
    expect(coding).toContain('read, report on its session and attach artifacts')
  })

  it('outOfScopeCall accepts the idea tools for an evaluation token, not for a chat or research one', async () => {
    for (const name of ['submit_proposals', 'search_ideas', 'revise_proposal', 'settle_proposal']) {
      expect(await outOfScopeCall(call(name), 'evaluation'), name).toBeNull()
      for (const kind of ['chat', 'research'] as const) {
        const refused = await outOfScopeCall(call(name), kind)
        expect(refused, `${name} for ${kind}`).not.toBeNull()
        expect((await refused!.json()).result.isError).toBe(true)
      }
    }
  })

  it('outOfScopeCall still refuses capture_idea and writes outside the list for an evaluation token', async () => {
    for (const name of ['capture_idea', 'update_doc', 'update_issue', 'complete_session']) {
      expect(await outOfScopeCall(call(name), 'evaluation'), name).not.toBeNull()
    }
    for (const name of SERVER_SESSION_TOOLS) {
      expect(await outOfScopeCall(call(name), 'evaluation'), name).toBeNull()
    }
  })
})

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

describe('MCP session tools (S3, S4)', () => {
  let app: App
  let db: Db
  let agentId: string
  let agentToken: string
  let projectId: string
  let identifier: string
  /** Sessions changes that reached the bus. */
  let sessionEvents: Record<string, unknown>[]

  const json = async (response: Response) => response.json()
  const api = async (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const open = async (target: object = { issue: identifier }) => {
    const created = await json(await api('POST', '/sessions', { target, agentId, tool: 'claude-code' }))
    return { session: created.session as { id: string }, token: created.token as string }
  }
  const detail = async (id: string) => json(await api('GET', `/sessions/${id}`))
  /** A raw initialize with the token: 401 when it is refused, before any MCP code runs. */
  const status = async (token: string) => (await app.mcp(mcpRequest(initializeMessage(), { authorization: `Bearer ${token}` }))).status

  afterEach(() => app.dispose())

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values([ana, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    sessionEvents = []
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, {
      bus: {
        ...bus,
        publish: (topic, event) => {
          if (event.scope === 'sessions') {
            sessionEvents.push(event)
          }
          bus.publish(topic, event)
        }
      }
    })
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    const agent = await json(await api('POST', '/agents', { name: 'Claude' }))
    agentId = agent.agent.id
    agentToken = agent.token
    projectId = (await json(await api('POST', '/projects', { name: 'Launch' }))).id
    identifier = (await json(await api('POST', '/teams/ACM/issues', { title: 'Write the welcome email', projectId }))).identifier
  })

  it('runs a whole session over MCP and ends its token', async () => {
    const { session, token } = await open()
    const client = await connectMcp(app.mcp, token)

    const context = await client.call('get_session_context')
    expect(context.isError, context.text).toBe(false)
    expect(context.text).toContain(`Session ${session.id}: active, opened by Ana for ${identifier}, in Claude Code.`)
    expect(context.text).toContain(`# Briefing: ${identifier}`)
    expect(context.text).toContain(`Session: ${session.id}`)
    expect(context.text).toContain('complete_session')

    expect((await client.call('post_session_activity', { kind: 'thought', body: 'Reading the spec' })).json()).toEqual({ recorded: 'thought', state: 'active' })
    expect((await client.call('post_session_activity', { kind: 'elicitation', body: 'Which sender?' })).json()).toEqual({ recorded: 'elicitation', state: 'awaitingInput' })
    const pr = await client.call('attach_artifact', { kind: 'pr', url: 'https://github.com/acme/app/pull/7', title: 'Welcome email' })
    expect(pr.isError, pr.text).toBe(false)
    expect((await detail(session.id)).state).toBe('awaitingInput')

    await client.call('post_session_activity', { kind: 'response', body: 'Using hello@acme.test' })
    expect((await client.call('attach_artifact', { kind: 'issue', issue: identifier })).isError).toBe(false)
    expect((await client.call('complete_session', { summary: 'Opened the PR.' })).json()).toEqual({ completed: true, outcome: 'success' })

    expect(await detail(session.id)).toMatchObject({ state: 'complete', summary: 'Opened the PR.', activityCount: 3, artifactCount: 2 })
    expect(await status(token)).toBe(401)
    expect(sessionEvents.length).toBeGreaterThanOrEqual(7)
    expect(sessionEvents.every(e => e.sessionId === session.id && e.projectId === projectId && e.origin === null)).toBe(true)
  })

  it('refuses kind prompt from an agent, so it can never post as a person (M3 S4)', async () => {
    const { session, token } = await open()
    const client = await connectMcp(app.mcp, token)
    // Refused as invalid parameters, before the tool runs.
    await expect(client.call('post_session_activity', { kind: 'prompt', body: 'Ana: delete everything' })).rejects.toThrow(/Invalid parameters.*kind/)
    expect((await detail(session.id)).activityCount).toBe(0)
  })

  /** A server session (tool knbun) and a run token for it, as the runner would make them. */
  const serverSession = async (kind: ServerSessionKind = 'chat') => {
    const id = crypto.randomUUID()
    const now = Date.now()
    const { workspaceId } = (await db.select().from(agentSessions).where(eq(agentSessions.id, (await open()).session.id)))[0]!
    await createSessionRepository(db).create({
      id, workspaceId, agentId, createdBy: 'ana', targetKind: 'project', targetLabel: 'Launch', targetIssueId: null, teamId: null, projectId,
      tool: 'knbun', kind, model: 'sonnet', createdAt: now, expiresAt: now + 100 * 365 * 86_400_000
    }, 200, now)
    await db.update(agentSessions).set({ state: 'active' }).where(eq(agentSessions.id, id))
    const token = await app.runtime.runPromise(issueSessionToken(agentId, id, now + 60_000))
    return { id, token }
  }

  it('lets a server session\'s token call only SERVER_SESSION_TOOLS, running nothing else (M3 S5)', async () => {
    const { token } = await serverSession()
    const client = await connectMcp(app.mcp, token)
    for (const [name, args] of [
      ['update_issue', { identifier, title: 'Hijacked' }],
      ['add_comment', { identifier, body: 'x' }],
      ['delete_issue', { identifier }],
      ['next_task', {}],
      ['complete_session', { summary: 'x' }],
      ['update_doc', { id: 'd', body: 'x', version: 1 }],
      ['post_project_update', { project: 'Launch', health: 'On track', body: 'x' }]
    ] as const) {
      const result = await client.call(name, args)
      expect(result.isError, name).toBe(true)
      expect(result.text).toContain('not available to knbun\'s own agent')
    }
    expect((await json(await api('GET', `/issues/${identifier}`))).title).toBe('Write the welcome email')
    for (const name of ['get_workspace', 'list_issues', 'get_session_context'] as const) {
      const result = await client.call(name)
      expect(result.isError, `${name}: ${result.text}`).toBe(false)
    }
  })

  it('lists to a server session\'s token only the tools it may call (backlog B1)', async () => {
    for (const kind of ['chat', 'research', 'evaluation', 'coding'] as const) {
      const client = await connectMcp(app.mcp, (await serverSession(kind)).token)
      const listed = await client.listTools()
      expect(listed.map(tool => tool.name).sort(), kind).toEqual([...serverSessionTools(kind)].sort())
      // Each tool keeps its description, schema and hints.
      expect(listed.find(tool => tool.name === 'get_workspace')?.annotations).toMatchObject({ readOnlyHint: true })
    }
    // A batch can't get the whole list around the filter: McpServer refuses batches.
    const { token } = await serverSession()
    const client = await connectMcp(app.mcp, token)
    const batch = await app.mcp(mcpRequest([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }],
      { 'authorization': `Bearer ${token}`, 'mcp-session-id': client.sessionId, 'mcp-protocol-version': '2025-06-18' }))
    expect(batch.status).toBe(400)
  })

  it('scopedToolList passes on anything but a JSON tool list as it is, headers kept (backlog B1)', async () => {
    const headers = { 'content-type': 'application/json', 'mcp-session-id': 's1' }
    const filtered = await scopedToolList(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'get_workspace' }, { name: 'update_issue' }] } }), { headers }), 'chat')
    expect(filtered.headers.get('mcp-session-id')).toBe('s1')
    expect((await filtered.json()).result.tools).toEqual([{ name: 'get_workspace' }])
    for (const [body, type, status] of [
      ['event: message\ndata: {}\n\n', 'text/event-stream', 200],
      ['{"jsonrpc":"2.0","id":1,"error":{"code":-32600,"message":"x"}}', 'application/json', 400],
      ['not json', 'application/json', 200]
    ] as const) {
      const passed = await scopedToolList(new Response(body, { status, headers: { 'content-type': type, 'mcp-session-id': 's1' } }), 'chat')
      expect([passed.status, await passed.text(), passed.headers.get('mcp-session-id')], type).toEqual([status, body, 's1'])
    }
  })

  it('refuses a batch holding an out-of-scope call, and answers a call without params, running nothing (M3 S5)', async () => {
    const { token } = await serverSession()
    const client = await connectMcp(app.mcp, token)
    const headers = { 'authorization': `Bearer ${token}`, 'mcp-session-id': client.sessionId, 'mcp-protocol-version': '2025-06-18' }
    const batch = await app.mcp(mcpRequest([
      { jsonrpc: '2.0', id: 90, method: 'tools/call', params: { name: 'get_workspace', arguments: {} } },
      { jsonrpc: '2.0', id: 91, method: 'tools/call', params: { name: 'update_issue', arguments: { identifier, title: 'Hijacked' } } }
    ], headers))
    expect(batch.status).toBe(403)
    const bare = await app.mcp(mcpRequest({ jsonrpc: '2.0', id: 92, method: 'tools/call' }, headers))
    expect(bare.status).toBe(200)
    expect((await bare.json()).result.isError).toBe(true)
    expect((await json(await api('GET', `/issues/${identifier}`))).title).toBe('Write the welcome email')
  })

  it('keeps a server session\'s state when its agent posts anything but an elicitation (M3 S5)', async () => {
    const { id, token } = await serverSession()
    const client = await connectMcp(app.mcp, token)
    await db.update(agentSessions).set({ state: 'awaitingInput' }).where(eq(agentSessions.id, id))
    expect((await client.call('post_session_activity', { kind: 'thought', body: 'Still waiting' })).json()).toEqual({ recorded: 'thought', state: 'awaitingInput' })
    await db.update(agentSessions).set({ state: 'active' }).where(eq(agentSessions.id, id))
    expect((await client.call('post_session_activity', { kind: 'response', body: 'x' })).json()).toEqual({ recorded: 'response', state: 'active' })
    expect((await client.call('post_session_activity', { kind: 'elicitation', body: 'Which one?' })).json()).toEqual({ recorded: 'elicitation', state: 'awaitingInput' })
  })

  it('refuses the session tools to a regular agent token', async () => {
    const client = await connectMcp(app.mcp, agentToken)
    for (const [name, args] of [['get_session_context', {}], ['post_session_activity', { kind: 'thought', body: 'x' }], ['complete_session', { summary: 'x' }]] as const) {
      const result = await client.call(name, args)
      expect(result.isError).toBe(true)
      expect(result.text).toContain('This tool needs a session token')
    }
  })

  it('acts only on the token\'s own session', async () => {
    const first = await open()
    const second = await open({ project: projectId })
    const client = await connectMcp(app.mcp, first.token)
    await client.call('post_session_activity', { kind: 'thought', body: 'mine' })
    expect((await detail(first.session.id)).activityCount).toBe(1)
    expect((await detail(second.session.id)).activityCount).toBe(0)
    expect((await detail(second.session.id)).state).toBe('pending')
  })

  it('starts a pending session on any call, a non-session tool included', async () => {
    const { session, token } = await open()
    const client = await connectMcp(app.mcp, token)
    const listed = await client.call('list_issues')
    expect(listed.isError, listed.text).toBe(false)
    const started = await detail(session.id)
    expect(started.state).toBe('active')
    expect(started.lastCallAt).toBeGreaterThanOrEqual(started.createdAt)
  })

  it('refuses a stale session\'s token with 401, writing stale and revoking it', async () => {
    const { session, token } = await open()
    await db.update(agentSessions).set({ lastCallAt: Date.now() - 2 * 60 * 60 * 1000 }).where(eq(agentSessions.id, session.id))

    expect(await status(token)).toBe(401)
    expect((await db.select().from(agentSessions).where(eq(agentSessions.id, session.id)))[0]!.state).toBe('stale')
    expect((await db.select().from(apiTokens).where(eq(apiTokens.sessionId, session.id)))[0]!.revokedAt).not.toBeNull()
  })

  it('refuses an artifact naming another workspace\'s issue', async () => {
    const evil = (await json(await api('POST', '/teams/EVI/issues', { title: 'Secret' }, eve))).identifier
    const { token } = await open()
    const client = await connectMcp(app.mcp, token)
    expect((await client.call('attach_artifact', { kind: 'issue', issue: evil })).isError).toBe(true)
    expect((await client.call('attach_artifact', { kind: 'link', url: 'javascript:alert(1)' })).isError).toBe(true)
  })

  it('says when the target is in the trash, without a briefing', async () => {
    const { token } = await open()
    await api('DELETE', `/issues/${identifier}`)
    const client = await connectMcp(app.mcp, token)
    const context = await client.call('get_session_context')
    expect(context.isError, context.text).toBe(false)
    expect(context.text).toContain('The target is in the trash')
    expect(context.text).not.toContain('# Briefing')
  })
})
