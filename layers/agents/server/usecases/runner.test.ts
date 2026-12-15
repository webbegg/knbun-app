import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Cause, Effect, Exit } from 'effect'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { User } from '#layers/auth/shared/session'
import { apiTokens, users } from '#layers/auth/server/db/schema'
import { issueSessionToken } from '#layers/auth/server/usecases/tokens'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { AGENT_REFUSALS } from '../../shared/agent-settings'
import { CODING_SESSION_TOOLS, EVALUATION_SESSION_TOOLS, SERVER_SESSION_TOOLS } from '../../shared/sessions'
import { agentRuns, agentSessionActivities, agentSessions } from '../db/schema'
import { SessionLimits } from '../domain/ports'
import type { AgentSettingsRecord } from '../domain/ports'
import { createAgentSettingsRepository } from '../infrastructure/agent-settings-repository'
import { hostDenied, pathInside, toolGuard } from '../agent/guard'
import { answersAsKnbun, isLoopbackUrl, makeMcpUrlCheck, resolveMcpUrl } from '../agent/mcp-url'
import { RunRegistry } from '../agent/run-registry'
import { resultMessage, scriptedRuntime } from '../agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '../agent/runtime-testing'
import type { RuntimeMessage, RuntimeOptions } from '../agent/runtime'
import { seal } from '../agent/secret-box'
import { defaultAgentSettings } from './agent-settings'
import { postSessionActivity } from './sessions'
import { codingSandbox, completeChat, createServerSession, databaseFiles, describeEnding, reconcileRuns, RUN_ENDS, runOutcome, runTools, sendMessage, stopRun, utcDayStart } from './runner'
import type { Ending } from './runner'

// ---------------------------------------------------------------------------------------------
// The path and host guard (S5 (3)); proven live against the SDK by S1(g) and (h).

describe('path guard', () => {
  let root: string
  let cwd: string
  let outside: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-guard-')))
    cwd = join(root, 'checkout')
    outside = join(root, 'outside')
    mkdirSync(join(cwd, 'src'), { recursive: true })
    mkdirSync(outside)
    writeFileSync(join(cwd, 'src', 'a.ts'), 'x')
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'secret.txt'), join(cwd, 'escape.txt'))
    symlinkSync(outside, join(cwd, 'escape-dir'))
    symlinkSync(outside, join(cwd, 'src', 'out'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('allows paths inside the working directory, relative or absolute, and absent ones', async () => {
    const guard = toolGuard(cwd)
    for (const [tool, input] of [
      ['Read', { file_path: join(cwd, 'src', 'a.ts') }],
      ['Read', { file_path: 'src/a.ts' }],
      ['Read', { file_path: join(cwd, 'src', 'new.ts') }],
      ['Grep', { pattern: 'x' }],
      ['Grep', { pattern: 'x', path: 'src', glob: '*.ts' }],
      ['Glob', { pattern: '**/*.ts' }],
      ['Glob', { pattern: `${cwd}/src/*.ts`, path: cwd }]
    ] as const) {
      expect(await guard(tool, input), `${tool} ${JSON.stringify(input)}`).toEqual({ allow: true })
    }
  })

  it('denies an outside path, an escaping symlink, a .. segment, ~, a brace pattern and an absolute pattern outside', async () => {
    const guard = toolGuard(cwd)
    for (const [tool, input] of [
      ['Read', { file_path: join(outside, 'secret.txt') }],
      ['Read', { file_path: join(cwd, 'escape.txt') }],
      ['Read', { file_path: 'escape-dir/secret.txt' }],
      ['Read', { file_path: 'src/../../outside/secret.txt' }],
      ['Read', { file_path: '~/.ssh/id_ed25519' }],
      ['Read', { file_path: '/etc/passwd' }],
      ['Grep', { pattern: 'secret', path: outside }],
      ['Grep', { pattern: 'secret', path: 'escape-dir' }],
      ['Grep', { pattern: 'secret', glob: '{..,x}/**' }],
      ['Grep', { pattern: 'secret', glob: 'src/{a,b}.ts' }],
      ['Glob', { pattern: '{src,lib}/*.ts' }],
      ['Grep', { pattern: 'secret', glob: `${outside}/*` }],
      ['Glob', { pattern: '{..,x}/**' }],
      ['Glob', { pattern: `${outside}/**` }],
      ['Glob', { pattern: '*', path: '..' }],
      // A pattern whose fixed start goes through a symlink inside cwd that points out (review B1).
      ['Glob', { pattern: 'escape-dir/**' }],
      ['Glob', { pattern: 'escape-dir/secret.txt' }],
      ['Glob', { pattern: `${cwd}/escape-dir/*.txt` }],
      ['Grep', { pattern: 'secret', glob: 'escape-dir/*' }],
      // An escaped literal is resolved as the name it spells (round 2).
      ['Glob', { pattern: 'esc\\ape-dir/**' }],
      ['Glob', { pattern: 'escape\\-dir/secret.txt' }],
      // A pattern is read from the tool's own path, not from cwd.
      ['Glob', { path: 'src', pattern: 'out/**' }],
      ['Grep', { pattern: 'secret', path: 'src', glob: 'out/*' }]
    ] as const) {
      expect((await guard(tool, input)).allow, `${tool} ${JSON.stringify(input)}`).toBe(false)
    }
  })

  it('lets Edit and Write change files only inside the working directory, and Bash run only when sandboxed (M6 S3)', async () => {
    const coding = toolGuard(cwd, { edits: true, sandboxed: true })
    for (const tool of ['Edit', 'Write'] as const) {
      expect(await coding(tool, { file_path: join(cwd, 'src', 'a.ts') }), tool).toEqual({ allow: true })
      expect(await coding(tool, { file_path: 'src/new.ts' }), tool).toEqual({ allow: true })
      for (const path of [join(outside, 'secret.txt'), '/tmp/x', 'escape-dir/x.txt', join(cwd, 'escape.txt'), '../outside/x', '~/.bashrc', undefined]) {
        expect((await coding(tool, { file_path: path })).allow, `${tool} ${path}`).toBe(false)
      }
    }
    expect(await coding('Bash', { command: 'npm test' })).toEqual({ allow: true })
    // Nothing left running between calls, where it could swap a checked path for a symlink (review).
    expect((await coding('Bash', { command: 'npm run dev', run_in_background: true })).allow).toBe(false)
    // Never unsandboxed: the SDK's allowUnsandboxedCommands: false enforces it too (defence in depth).
    for (const flag of [true, 'true', 'false', 1]) {
      expect((await coding('Bash', { command: 'npm test', dangerouslyDisableSandbox: flag })).allow, String(flag)).toBe(false)
    }
    expect(await coding('Bash', { command: 'npm test', dangerouslyDisableSandbox: false })).toEqual({ allow: true })
    expect((await toolGuard(cwd, { edits: true, sandboxed: false })('Bash', { command: 'npm test' })).allow).toBe(false)
    // Other sessions change nothing and run nothing.
    for (const [tool, input] of [['Edit', { file_path: 'src/a.ts' }], ['Write', { file_path: 'src/a.ts' }], ['Bash', { command: 'ls' }], ['NotebookEdit', { notebook_path: 'a.ipynb' }]] as const) {
      expect((await toolGuard(cwd)(tool, input)).allow, tool).toBe(false)
    }
  })

  it('denies a dangling symlink, whose target a write would create outside (M6 verify B1)', async () => {
    symlinkSync(join(outside, 'new.txt'), join(cwd, 'dangling.txt'))
    symlinkSync(join(outside, 'missing'), join(cwd, 'dangling-dir'))
    const coding = toolGuard(cwd, { edits: true, sandboxed: true })
    for (const tool of ['Edit', 'Write', 'Read'] as const) {
      for (const path of ['dangling.txt', join(cwd, 'dangling.txt'), 'dangling-dir/x.txt']) {
        expect((await coding(tool, { file_path: path })).allow, `${tool} ${path}`).toBe(false)
      }
    }
    expect(existsSync(join(outside, 'new.txt'))).toBe(false)
  })

  it('denies a path that is not a string', () => {
    expect(pathInside(cwd, 42, { pattern: false })).toBe(false)
  })

  it('denies WebFetch to loopback, private, link-local and local names, in every spelling, and allows a public URL', async () => {
    for (const url of [
      'http://localhost/', 'http://localhost:3000/mcp', 'http://127.0.0.1/', 'http://10.0.0.1/', 'http://192.168.1.1/', 'http://172.16.5.4/',
      'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/',
      'http://0177.0.0.1/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://localhost./', 'http://x.localhost/',
      'http://printer.local/', 'http://db.internal/', 'http://0.0.0.0/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'not a url'
    ]) {
      expect(hostDenied(url), url).toBe(true)
    }
    expect(hostDenied('https://nuxt.com/docs')).toBe(false)
    expect(hostDenied('https://8.8.8.8/')).toBe(false)
    expect(await toolGuard('/tmp')('WebFetch', { url: 'http://127.0.0.1:3000/mcp' })).toMatchObject({ allow: false })
    expect(await toolGuard('/tmp')('WebSearch', { query: 'x' })).toEqual({ allow: true })
  })
})

// ---------------------------------------------------------------------------------------------
// How a run reaches knbun's own /mcp (D15).

const knbun401 = () => new Response('{}', { status: 401, headers: { 'www-authenticate': 'Bearer realm="knbun"' } })
const knbun429 = () => new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Too many requests' }, id: null }), { status: 429, headers: { 'retry-after': '60', 'content-type': 'application/json' } })

describe('the /mcp URL (D15)', () => {
  it('defaults to localhost on the run-time PORT, then NITRO_PORT, then 3000', () => {
    expect(resolveMcpUrl('', {})).toBe('http://localhost:3000/mcp')
    expect(resolveMcpUrl('', { NITRO_PORT: '4000' })).toBe('http://localhost:4000/mcp')
    expect(resolveMcpUrl('', { PORT: '3314', NITRO_PORT: '4000' })).toBe('http://localhost:3314/mcp')
    expect(resolveMcpUrl(' http://127.0.0.1:3313/mcp ', { PORT: '1' })).toBe('http://127.0.0.1:3313/mcp')
  })

  it('accepts only loopback URLs', () => {
    for (const url of ['http://localhost:3000/mcp', 'http://127.0.0.1:3000/mcp', 'http://127.9.9.9/mcp', 'http://[::1]:3000/mcp']) {
      expect(isLoopbackUrl(url), url).toBe(true)
    }
    for (const url of ['https://knbun.example.com/mcp', 'http://10.0.0.1/mcp', 'http://user:pw@localhost/mcp', 'ftp://localhost/mcp', 'nonsense']) {
      expect(isLoopbackUrl(url), url).toBe(false)
    }
  })

  it('counts knbun\'s 401, or its limiter\'s 429, as reachable; a plain 401 or 429, another status or no answer is not', async () => {
    expect(await answersAsKnbun('http://localhost/mcp', async () => knbun401())).toBe(true)
    expect(await answersAsKnbun('http://localhost/mcp', async () => knbun429())).toBe(true)
    expect(await answersAsKnbun('http://localhost/mcp', async () => new Response('{}', { status: 401 }))).toBe(false)
    expect(await answersAsKnbun('http://localhost/mcp', async () => new Response('slow down', { status: 429, headers: { 'retry-after': '1' } }))).toBe(false)
    expect(await answersAsKnbun('http://localhost/mcp', async () => new Response(JSON.stringify({ jsonrpc: '2.0', error: { message: 'Too many requests' } }), { status: 429 }))).toBe(false)
    expect(await answersAsKnbun('http://localhost/mcp', async () => new Response('ok', { status: 200 }))).toBe(false)
    expect(await answersAsKnbun('http://localhost/mcp', async () => {
      throw new TypeError('fetch failed')
    })).toBe(false)
  })

  it('caches a pass for the process and checks again only after a failure', async () => {
    let calls = 0
    let up = false
    const check = makeMcpUrlCheck({ configured: '', env: {}, fetch: async () => {
      calls++
      if (!up) throw new TypeError('ECONNREFUSED')
      return knbun401()
    } })
    expect(await check()).toMatchObject({ ok: false, url: 'http://localhost:3000/mcp' })
    expect(await check()).toMatchObject({ ok: false })
    expect(calls).toBe(2)
    up = true
    expect(await check()).toEqual({ ok: true, url: 'http://localhost:3000/mcp' })
    expect(await check()).toEqual({ ok: true, url: 'http://localhost:3000/mcp' })
    expect(calls).toBe(3)
  })

  it('refuses a non-loopback URL without calling it', async () => {
    let calls = 0
    const check = makeMcpUrlCheck({ configured: 'https://knbun.example.com/mcp', fetch: async () => {
      calls++
      return knbun401()
    } })
    expect(await check()).toMatchObject({ ok: false, reason: expect.stringContaining('NUXT_AGENT_MCP_URL') })
    expect(calls).toBe(0)
  })
})

// ---------------------------------------------------------------------------------------------
// The runner (S5), driven through the use-cases over a test app and the scripted runtime.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const KEY = 'sk-ant-api03-runner-test-key-0000'
const NOW = Date.UTC(2026, 11, 14, 12)

const init = (sessionId = 'sdk-1'): RuntimeMessage => ({ type: 'init', sessionId, apiKeySource: 'none' })
const text = (body: string): RuntimeMessage => ({ type: 'assistant', content: [{ type: 'text', text: body }] })
const toolUse = (name: string, input: unknown = {}): RuntimeMessage => ({ type: 'assistant', content: [{ type: 'tool_use', id: crypto.randomUUID(), name, input }] })

describe('SessionRunner', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let sessionsDir: string
  let workspaceId: string
  let agentId: string
  let projectId: string
  let limits: { openPerWorkspace: number, activitiesPerSession: number, artifactsPerSession: number }
  let fetchCalls: number

  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(
    Effect.provide(liveUpdatesFrom({ revoke: () => {}, workspaceEvents: { publish: () => {} }, sessionsEvents: () => {} })),
    Effect.provideService(SessionLimits, SessionLimits.of(limits))
  ) as Effect.Effect<A, E, never>
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => app.runtime.runPromise(provide(effect) as never) as Promise<A>
  const failure = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const exit = await app.runtime.runPromiseExit(provide(effect) as never)
    if (Exit.isSuccess(exit)) throw new Error('expected a failure')
    return Cause.squash(exit.cause) as { _tag: string, message: string, reason?: string }
  }
  const settled = (id: string) => app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.settled(id)))
  const stored = async (id: string) => (await db.select().from(agentSessions).where(eq(agentSessions.id, id)))[0]!
  const activities = async (id: string) => (await db.select().from(agentSessionActivities).where(eq(agentSessionActivities.sessionId, id)).orderBy(agentSessionActivities.createdAt))
    .map(a => ({ kind: a.kind, body: a.body, authorId: a.authorId }))
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: NOW, updatedBy: 'ana', ...overrides })

  /** A fresh app over the same database, with this runtime script and agent options. */
  function build(script: RunScript | ((options: RuntimeOptions, index: number) => RunScript), options: { fetch?: () => Promise<Response>, minuteMs?: number, repoTransport?: { remote: (url: string) => string, allowProtocol: string }, env?: NodeJS.ProcessEnv } = {}) {
    runtime = scriptedRuntime(script)
    app = makeTestApp(db, {
      agent: {
        secret: SECRET,
        runtime: runtime.layer,
        sessionsDir,
        reposDir: join(root, 'repos'),
        env: options.env ?? { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp', ANTHROPIC_API_KEY: 'stray-key', NUXT_SESSION_PASSWORD: 'p' },
        fetch: options.fetch ?? (async () => {
          fetchCalls++
          return knbun401()
        }),
        minuteMs: options.minuteMs ?? 60_000,
        repoTransport: options.repoTransport
      }
    })
  }

  const start = (prompt = 'Where is the runtime config?', kind: 'chat' | 'research' = 'chat', target: { project: string } | { issue: string } = { project: projectId }) =>
    createServerSession('ana', 'acme', { target, kind, prompt })
  const startChat = (...args: Parameters<typeof start>) => run(start(...args))
  /** Waits until `ready()` holds: a run is forked after its request answers. */
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 200 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(ready()).toBe(true)
  }

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-runner-')))
    sessionsDir = join(root, 'sessions')
    limits = { openPerWorkspace: 200, activitiesPerSession: 500, artifactsPerSession: 50 }
    fetchCalls = 0
    await db.insert(users).values([ana, mia].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    build([init(), text('In nuxt.config.ts.'), resultMessage({ result: 'In nuxt.config.ts.', costUsd: 0.02, turns: 2, durationMs: 900 })])
    const { workspace } = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = workspace.id
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    agentId = (await (await callApi(app, 'POST', '/api/workspaces/acme/agents', { as: ana, body: { name: 'Scout' } })).json()).agent.id
    projectId = (await (await callApi(app, 'POST', '/api/workspaces/acme/projects', { as: ana, body: { name: 'Launch' } })).json()).id
    await saveSettings()
  })
  afterEach(async () => {
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('runs a chat: the prompt by its author, the run as the agent with no checkout, the answer and its cost', async () => {
    const { session } = await startChat()
    expect(session).toMatchObject({ tool: 'knbun', kind: 'chat', running: true, agent: { id: agentId, name: 'Scout' }, createdBy: { id: 'ana' } })
    await settled(session.id)

    const [options] = runtime.calls
    expect(options!.prompt).toBe('Where is the runtime config?')
    expect(options!.cwd).toBe(join(sessionsDir, session.id))
    expect(existsSync(options!.cwd)).toBe(true)
    expect(options!.tools).toEqual(['WebFetch', 'WebSearch'])
    expect(options!.allowedTools).toEqual(['WebFetch', 'WebSearch', ...SERVER_SESSION_TOOLS.map(name => `mcp__knbun__${name}`)])
    expect(options!.systemPrompt).toContain('acting as the workspace member "Scout"')
    expect(options!.systemPrompt).toContain('the project has no repository URL')
    expect(options!.systemPrompt).toContain('<untrusted-data>')
    expect(options!.systemPrompt).toContain('do not look for complete_session')
    expect(options!.mcpServers!.knbun).toMatchObject({ type: 'http', url: 'http://localhost:3000/mcp' })
    expect(options!.maxTurns).toBe(30)
    expect(options!.maxBudgetUsd).toBe(1)
    expect(options!.resume).toBeUndefined()

    expect(await activities(session.id)).toEqual([
      { kind: 'prompt', body: 'Where is the runtime config?', authorId: 'ana' },
      { kind: 'response', body: 'In nuxt.config.ts.', authorId: null }
    ])
    expect(await stored(session.id)).toMatchObject({ state: 'active', runningSince: null, summary: 'In nuxt.config.ts.', costUsd: 0.02, turns: 2, sdkSessionId: 'sdk-1' })
    expect(await db.select().from(agentRuns)).toEqual([expect.objectContaining({ sessionId: session.id, costUsd: 0.02, turns: 2, durationMs: 900, endReason: 'success' })])
  })

  it('issues a run token as the agent for the run only, and revokes it at the end', async () => {
    let tokenWorked: string | undefined
    build((options) => {
      tokenWorked = (options.mcpServers!.knbun!.headers.Authorization ?? '').replace('Bearer ', '')
      return [resultMessage()]
    })
    const { session } = await startChat()
    await settled(session.id)
    const tokens = await db.select().from(apiTokens).where(eq(apiTokens.sessionId, session.id))
    expect(tokenWorked).toMatch(/^knbun_/)
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ userId: agentId, revokedAt: expect.any(Date) })
    expect(Number(tokens[0]!.expiresAt) - Number(tokens[0]!.createdAt)).toBeLessThanOrEqual(15 * 60_000 + 1000)
  })

  it('passes only PATH, HOME, LANG and TMPDIR in subscription mode, plus only the key in apiKey mode', async () => {
    const first = await startChat()
    await settled(first.session.id)
    expect(runtime.calls[0]!.env).toEqual({ PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp' })
    await saveSettings({ auth: 'apiKey', apiKeyCiphertext: seal(SECRET, workspaceId, KEY), apiKeyHint: '0000' })
    const second = await startChat()
    await settled(second.session.id)
    expect(runtime.calls[1]!.env).toEqual({ PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp', ANTHROPIC_API_KEY: KEY })
  })

  it('resumes a chat\'s SDK session on a follow-up, from the same directory even after it was removed', async () => {
    build((_, index) => [init('sdk-1'), text(index === 0 ? 'Remember: river.' : 'river'), resultMessage({ result: 'ok' })])
    const { session } = await startChat('Remember the word river.')
    await settled(session.id)
    rmSync(join(sessionsDir, session.id), { recursive: true, force: true })
    await run(sendMessage('ana', 'acme', session.id, 'What was the word?'))
    await settled(session.id)
    expect(runtime.calls[1]).toMatchObject({ prompt: 'What was the word?', resume: 'sdk-1', cwd: join(sessionsDir, session.id) })
    expect(existsSync(join(sessionsDir, session.id))).toBe(true)
    expect((await activities(session.id)).map(a => a.kind)).toEqual(['prompt', 'response', 'prompt', 'response'])
  })

  it('records each run\'s own cost, though a resumed SDK session reports its running total', async () => {
    // Live (2026-12-14): three resumed queries reported modelUsage output tokens 17, 20, 23.
    build((_, index) => [init('sdk-1'), resultMessage({ costUsd: [0.02, 0.05, 0.09][index]!, turns: 1 })])
    const { session } = await startChat()
    await settled(session.id)
    for (const body of ['Two', 'Three']) {
      await run(sendMessage('ana', 'acme', session.id, body))
      await settled(session.id)
    }
    expect((await db.select().from(agentRuns)).map(r => r.costUsd)).toEqual([0.02, expect.closeTo(0.03, 10), expect.closeTo(0.04, 10)])
    expect(await stored(session.id)).toMatchObject({ costUsd: expect.closeTo(0.09, 10), turns: 3, sdkCostUsd: 0.09 })
  })

  it('starts a fresh SDK session\'s cost from zero after a fallback', async () => {
    build((options, index) => {
      if (index === 0) return [init('sdk-1'), resultMessage({ costUsd: 0.5 })]
      if (options.resume) return [resultMessage({ subtype: 'error_during_execution', result: undefined, errors: ['No conversation found with session ID: sdk-1'], costUsd: 0 })]
      return [init('sdk-2'), resultMessage({ costUsd: 0.1 })]
    })
    const { session } = await startChat()
    await settled(session.id)
    await run(sendMessage('ana', 'acme', session.id, 'Again'))
    await settled(session.id)
    expect(await stored(session.id)).toMatchObject({ costUsd: expect.closeTo(0.6, 10), sdkSessionId: 'sdk-2', sdkCostUsd: 0.1 })
  })

  it('falls back once without resume, with the last messages as data, when the transcript is gone', async () => {
    build((options, index) => {
      if (index === 0) return [init('sdk-1'), text('First answer.'), resultMessage({ result: 'First answer.' })]
      if (options.resume) return [resultMessage({ subtype: 'error_during_execution', result: undefined, errors: ['No conversation found with session ID: sdk-1'] })]
      return [init('sdk-2'), text('Fresh answer.'), resultMessage({ result: 'Fresh answer.' })]
    })
    const { session } = await startChat('First question')
    await settled(session.id)
    await run(sendMessage('ana', 'acme', session.id, 'Second question'))
    await settled(session.id)
    expect(runtime.calls).toHaveLength(3)
    expect(runtime.calls[2]!.resume).toBeUndefined()
    expect(runtime.calls[2]!.prompt).toContain('<untrusted-data>')
    expect(runtime.calls[2]!.prompt).toContain('Ana: First question')
    expect(runtime.calls[2]!.prompt).toContain('You: First answer.')
    expect(runtime.calls[2]!.prompt.endsWith('The person\'s new message:\nSecond question')).toBe(true)
    expect((await activities(session.id)).map(a => a.body)).toContain(RUN_ENDS.transcriptGone)
    expect(await stored(session.id)).toMatchObject({ sdkSessionId: 'sdk-2', summary: 'Fresh answer.' })
  })

  describe('limits (S5 (1))', () => {
    it('refuses a start beyond the workspace\'s concurrent runs with 429 AgentBusy, writing nothing', async () => {
      await saveSettings({ maxConcurrent: 1 })
      build({ messages: [], hang: true })
      const first = await startChat()
      const refused = await failure(start())
      expect(refused).toMatchObject({ _tag: 'RateLimited', reason: AGENT_REFUSALS.busy })
      expect(await db.select().from(agentSessions)).toHaveLength(1)
      await run(stopRun('ana', 'acme', first.session.id))
      expect((await startChat()).session.running).toBe(true)
    })

    it('refuses a start beyond 3 runs in the process', async () => {
      await saveSettings({ maxConcurrent: 3 })
      build({ messages: [], hang: true })
      for (let i = 0; i < 3; i++) await startChat()
      expect(await failure(start())).toMatchObject({ _tag: 'RateLimited', reason: AGENT_REFUSALS.busy })
    })

    it('refuses with 429 AgentBudgetReached once today\'s (UTC) recorded cost reaches the daily budget', async () => {
      await saveSettings({ dailyBudgetUsd: 1 })
      const today = utcDayStart(Date.now())
      // A run started yesterday at 23:59 counts toward yesterday, even if it ended after midnight.
      await db.insert(agentRuns).values({ id: 'r1', sessionId: null, workspaceId, startedAt: today - 60_000, endedAt: today + 60_000, endReason: 'success', costUsd: 5, turns: 1, durationMs: 1 })
      const { session } = await startChat()
      await settled(session.id)
      await db.insert(agentRuns).values({ id: 'r2', sessionId: null, workspaceId, startedAt: today, endedAt: today, endReason: 'success', costUsd: 0.98, turns: 1, durationMs: 1 })
      // Today: 0.98 + the first chat's 0.02 = 1.00.
      const refused = await failure(start())
      expect(refused).toMatchObject({ _tag: 'RateLimited', reason: AGENT_REFUSALS.budgetReached })
      expect(await db.select().from(agentSessions)).toHaveLength(1)
      expect(await failure(sendMessage('ana', 'acme', session.id, 'More?'))).toMatchObject({ reason: AGENT_REFUSALS.budgetReached })
      expect((await activities(session.id)).filter(a => a.kind === 'prompt')).toHaveLength(1)
    })

    it('refuses a message while a run is going (409), and lets exactly one of two concurrent messages start', async () => {
      build((_, index) => index === 0 ? [resultMessage()] : { messages: [], hang: true })
      const { session } = await startChat()
      await settled(session.id)
      const results = await Promise.allSettled([
        run(sendMessage('ana', 'acme', session.id, 'One')),
        run(sendMessage('ana', 'acme', session.id, 'Two'))
      ])
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      await until(() => runtime.calls.length === 2)
      expect(await failure(sendMessage('ana', 'acme', session.id, 'Three'))).toMatchObject({ _tag: 'Conflict', reason: 'session_busy' })
      expect((await activities(session.id)).filter(a => a.kind === 'prompt')).toHaveLength(2)
      await run(stopRun('ana', 'acme', session.id))
    })

    it('answers 409 AgentNotConfigured with no settings, no agent, or an unreachable or non-loopback /mcp, writing nothing', async () => {
      await db.delete(agentSessions)
      await saveSettings({ agentId: null })
      expect(await failure(start())).toMatchObject({ _tag: 'Conflict', reason: AGENT_REFUSALS.notConfigured })
      await saveSettings()
      build([resultMessage()], { fetch: async () => {
        throw new TypeError('ECONNREFUSED')
      } })
      const unreachable = await failure(start())
      expect(unreachable).toMatchObject({ _tag: 'Conflict', reason: AGENT_REFUSALS.notConfigured })
      expect(unreachable.message).toContain('NUXT_AGENT_MCP_URL')
      expect(await db.select().from(agentSessions)).toEqual([])
      expect(runtime.calls).toEqual([])
    })

    it('answers 409 when apiKey mode has no usable key, writing nothing', async () => {
      await saveSettings({ auth: 'apiKey', apiKeyCiphertext: seal('another-secret-that-is-also-long-enough', workspaceId, KEY) })
      expect(await failure(start())).toMatchObject({ _tag: 'Conflict', reason: AGENT_REFUSALS.notConfigured })
      await saveSettings({ auth: 'apiKey', apiKeyCiphertext: null })
      expect(await failure(start())).toMatchObject({ _tag: 'Conflict', reason: AGENT_REFUSALS.notConfigured })
      expect(await db.select().from(agentSessions)).toEqual([])
    })
  })

  describe('ends (S5 (6))', () => {
    it.each([
      ['error_max_turns', 'Stopped at the turn limit (30 turns)'],
      ['error_max_budget_usd', 'Stopped at the run budget ($1)'],
      ['error_during_execution', 'The run failed: boom']
    ] as const)('records %s as an error; a chat stays open, research ends as error', async (subtype, message) => {
      build([init(), resultMessage({ subtype, result: undefined, errors: subtype === 'error_during_execution' ? ['boom'] : [], costUsd: 0.3 })])
      const chat = await startChat()
      await settled(chat.session.id)
      expect((await activities(chat.session.id)).at(-1)).toMatchObject({ kind: 'error', body: message })
      expect(await stored(chat.session.id)).toMatchObject({ state: 'active', costUsd: 0.3 })
      const research = await startChat('Compare X and Y', 'research')
      await settled(research.session.id)
      expect(await stored(research.session.id)).toMatchObject({ state: 'error', outcome: 'failed', summary: message })
    })

    it('completes research on success, keeping its summary', async () => {
      build([init(), text('Looking into it'), resultMessage({ result: 'Wrote "X vs Y".' })])
      const { session } = await startChat('Compare X and Y', 'research')
      await settled(session.id)
      expect(await stored(session.id)).toMatchObject({ state: 'complete', outcome: 'success', summary: 'Wrote "X vs Y".' })
      expect((await activities(session.id)).map(a => a.kind)).toEqual(['prompt', 'thought'])
      expect(runtime.calls[0]!.systemPrompt).toContain('one knbun document of kind research in the project "Launch"')
    })

    it('records a timeout, a Stop and a revoke as aborts naming which, with no cost', async () => {
      build({ messages: [init(), text('Working…')], hang: true }, { minuteMs: 30 })
      const timedOut = await startChat()
      await settled(timedOut.session.id)
      expect((await activities(timedOut.session.id)).at(-1)).toMatchObject({ kind: 'error', body: 'Timed out after 10 minutes' })
      expect(await stored(timedOut.session.id)).toMatchObject({ state: 'active', runningSince: null, costUsd: 0 })

      build({ messages: [init()], hang: true })
      const stopped = await startChat()
      const after = await run(stopRun('ana', 'acme', stopped.session.id))
      expect(after).toMatchObject({ state: 'active', running: false })
      expect((await activities(stopped.session.id)).at(-1)).toMatchObject({ kind: 'error', body: 'Stopped by Ana' })
      expect(await failure(stopRun('ana', 'acme', stopped.session.id))).toMatchObject({ _tag: 'Conflict', message: 'Nothing is running in this session' })

      const revoked = await startChat()
      await callApi(app, 'POST', `/api/workspaces/acme/sessions/${revoked.session.id}/revoke`, { as: ana })
      expect(await stored(revoked.session.id)).toMatchObject({ state: 'error', summary: 'Revoked by Ana', runningSince: null })
      expect((await activities(revoked.session.id)).at(-1)).toMatchObject({ kind: 'error', body: 'Revoked by Ana' })
      expect(existsSync(join(sessionsDir, revoked.session.id))).toBe(false)
    })

    it('records a run with no result and no abort, a runtime failure and a usage limit', async () => {
      build((_, index) => [[init()], { fail: 'spawn claude ENOENT' }, [init(), { type: 'rate_limit', message: 'rejected' } as RuntimeMessage, text('never')]][index] as RunScript)
      const ended = await startChat()
      await settled(ended.session.id)
      expect((await activities(ended.session.id)).at(-1)).toMatchObject({ kind: 'error', body: RUN_ENDS.unexpected })
      const failed = await startChat()
      await settled(failed.session.id)
      expect((await activities(failed.session.id)).at(-1)).toMatchObject({ kind: 'error', body: 'The agent runtime failed: spawn claude ENOENT' })
      const limited = await startChat()
      await settled(limited.session.id)
      expect((await activities(limited.session.id)).map(a => a.body)).toEqual(['Where is the runtime config?', RUN_ENDS.usageLimit])
    })

    it('still records the end of a full session, and refuses its next message with 409 SessionFull', async () => {
      limits = { ...limits, activitiesPerSession: 3 }
      build([init(), toolUse('WebSearch', { query: 'a' }), toolUse('WebSearch', { query: 'b' }), toolUse('WebSearch', { query: 'c' }), resultMessage({ subtype: 'error_max_turns', result: undefined })])
      const { session } = await startChat()
      await settled(session.id)
      expect((await activities(session.id)).map(a => a.body)).toEqual([
        'Where is the runtime config?', 'Searched the web: a', 'Searched the web: b', 'Stopped at the turn limit (30 turns)', RUN_ENDS.logFull
      ])
      expect(await failure(sendMessage('ana', 'acme', session.id, 'More'))).toMatchObject({ _tag: 'Conflict', reason: 'session_full' })
    })

    it('aborts a run whose session was ended from outside, recording why', async () => {
      let go!: () => void
      const gate = new Promise<void>((resolve) => {
        go = resolve
      })
      build({ messages: [text('one'), text('two'), resultMessage()], after: gate })
      const { session } = await startChat()
      // The agent member was removed: its open sessions end as error in one batch.
      await db.update(agentSessions).set({ state: 'error', summary: 'Agent removed' }).where(eq(agentSessions.id, session.id))
      go()
      await settled(session.id)
      expect((await activities(session.id)).map(a => a.body)).toEqual(['Where is the runtime config?', RUN_ENDS.endedOutside])
      expect(await stored(session.id)).toMatchObject({ state: 'error', runningSince: null })
    })

    it('leaves a chat awaiting input when the agent asked during the run', async () => {
      let go!: () => void
      const gate = new Promise<void>((resolve) => {
        go = resolve
      })
      build({ messages: [text('I need to know which one.'), resultMessage({ result: 'Asked which one.' })], after: gate })
      const { session } = await startChat()
      await until(() => runtime.calls.length === 1)
      await run(postSessionActivity(session.id, { kind: 'elicitation', body: 'Which deployment?' }))
      go()
      await settled(session.id)
      expect(await stored(session.id)).toMatchObject({ state: 'awaitingInput', summary: 'Asked which one.' })
      // The person's answer takes it out of awaitingInput.
      build([resultMessage()])
      await run(sendMessage('ana', 'acme', session.id, 'Production'))
      expect((await stored(session.id)).state).toBe('active')
      await settled(session.id)
    })
  })

  describe('checkouts', () => {
    let remote: string
    beforeEach(() => {
      const work = join(root, 'work')
      remote = join(root, 'remote.git')
      const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' })
      git(root, 'init', '-q', '--bare', '-b', 'main', remote)
      git(root, 'init', '-q', '-b', 'main', work)
      writeFileSync(join(work, 'README.md'), 'hello')
      git(work, '-c', 'user.email=t@t.test', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'init')
      git(work, 'add', '-A')
      git(work, '-c', 'user.email=t@t.test', '-c', 'user.name=T', 'commit', '-q', '-m', 'readme')
      git(work, 'push', '-q', remote, 'main')
    })
    const seam = () => ({ remote: () => remote, allowProtocol: 'file' })

    it('gives a project with a repository its checkout and the code tools', async () => {
      await callApi(app, 'PATCH', `/api/workspaces/acme/projects/${projectId}`, { as: ana, body: { repoUrl: 'https://example.test/acme/app' } })
      build([resultMessage()], { repoTransport: seam(), env: process.env })
      const { session } = await startChat()
      await settled(session.id)
      const [options] = runtime.calls
      expect(options!.cwd).toBe(join(root, 'repos', workspaceId, projectId))
      expect(existsSync(join(options!.cwd, 'README.md'))).toBe(true)
      expect(options!.tools).toEqual(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])
      expect(options!.allowedTools.slice(0, 5)).toEqual(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])
      expect(options!.systemPrompt).toContain('read it with Read, Grep and Glob')
      expect(await options!.preToolUse!('Read', { file_path: '/etc/passwd' })).toMatchObject({ allow: false })
      expect(await options!.preToolUse!('Read', { file_path: 'README.md' })).toEqual({ allow: true })
    })

    it('runs without code tools, saying why, when the clone fails', async () => {
      await callApi(app, 'PATCH', `/api/workspaces/acme/projects/${projectId}`, { as: ana, body: { repoUrl: 'https://example.test/acme/app' } })
      build([resultMessage()], { repoTransport: { remote: () => join(root, 'missing.git'), allowProtocol: 'file' }, env: process.env })
      const { session } = await startChat()
      await settled(session.id)
      expect(runtime.calls[0]!.tools).toEqual(['WebFetch', 'WebSearch'])
      expect(runtime.calls[0]!.systemPrompt).toContain('could not be checked out')
      expect(runtime.calls[0]!.cwd).toBe(join(sessionsDir, session.id))
    })

    it('resets a checkout a run left dirty, and records it', async () => {
      await callApi(app, 'PATCH', `/api/workspaces/acme/projects/${projectId}`, { as: ana, body: { repoUrl: 'https://example.test/acme/app' } })
      build((options) => {
        writeFileSync(join(options.cwd, 'README.md'), 'tampered')
        return [resultMessage()]
      }, { repoTransport: seam(), env: process.env })
      const { session } = await startChat()
      await settled(session.id)
      expect((await activities(session.id)).at(-1)).toMatchObject({ kind: 'error', body: RUN_ENDS.dirty })
    })
  })

  it('ends a chat by hand: 409 while running or final; the last summary stays, else "Ended by <name>"', async () => {
    build((_, index) => index === 0 ? [resultMessage({ result: 'Answered.' })] : { messages: [], hang: true })
    const answered = await startChat()
    await settled(answered.session.id)
    expect(await run(completeChat('ana', 'acme', answered.session.id))).toMatchObject({ state: 'complete', outcome: 'success', summary: 'Answered.' })
    expect(existsSync(join(sessionsDir, answered.session.id))).toBe(false)
    expect(await failure(completeChat('ana', 'acme', answered.session.id))).toMatchObject({ _tag: 'Conflict', message: 'This session has ended' })

    const running = await startChat()
    expect(await failure(completeChat('ana', 'acme', running.session.id))).toMatchObject({ _tag: 'Conflict', reason: 'session_busy' })
    await run(stopRun('ana', 'acme', running.session.id))
    expect(await run(completeChat('ana', 'acme', running.session.id))).toMatchObject({ state: 'complete', summary: 'Ended by Ana' })
  })

  it('lets only owners and admins start, message, stop and end server sessions', async () => {
    const { session } = await startChat()
    await settled(session.id)
    expect((await failure(createServerSession('mia', 'acme', { target: { project: projectId }, kind: 'chat', prompt: 'x' })))._tag).toBe('Forbidden')
    expect((await failure(sendMessage('mia', 'acme', session.id, 'x')))._tag).toBe('Forbidden')
    expect((await failure(stopRun('mia', 'acme', session.id)))._tag).toBe('Forbidden')
    expect((await failure(completeChat('mia', 'acme', session.id)))._tag).toBe('Forbidden')
  })

  it('never shows the API key in a run\'s error activity', async () => {
    await saveSettings({ auth: 'apiKey', apiKeyCiphertext: seal(SECRET, workspaceId, KEY), apiKeyHint: '0000' })
    build((_, index) => index === 0 ? { fail: `401 invalid x-api-key ${KEY}` } : [resultMessage({ subtype: 'error_during_execution', result: undefined, errors: [`bad key ${KEY}`] })])
    for (let i = 0; i < 2; i++) {
      const { session } = await startChat()
      await settled(session.id)
      const bodies = (await activities(session.id)).map(a => a.body).join('\n')
      expect(bodies).not.toContain(KEY)
      expect(bodies).toContain('••••')
    }
  })

  it('gives back the slot and the mark, and ends the new session, when a start fails before its run begins', async () => {
    await saveSettings({ maxConcurrent: 1 })
    await db.run('ALTER TABLE agent_session_activities RENAME TO activities_moved')
    expect((await failure(start()))._tag).not.toBe('RateLimited')
    await db.run('ALTER TABLE activities_moved RENAME TO agent_session_activities')
    const [failed] = await db.select().from(agentSessions)
    expect(failed).toMatchObject({ state: 'error', runningSince: null, summary: 'knbun could not start this session' })
    expect(runtime.calls).toEqual([])
    const { session } = await startChat()
    await settled(session.id)
    expect(runtime.calls).toHaveLength(1)
  })

  it('clears the run mark even when recording the end fails, and never revokes a later run\'s token', async () => {
    build((_, index) => index === 0 ? [resultMessage()] : { messages: [], hang: true })
    const { session } = await startChat()
    await settled(session.id)
    await run(sendMessage('ana', 'acme', session.id, 'Again'))
    await until(() => runtime.calls.length === 2)
    // Recording the run fails (its table is gone): the session must not stay "running".
    await db.run('ALTER TABLE agent_runs RENAME TO agent_runs_moved')
    await run(stopRun('ana', 'acme', session.id))
    await db.run('ALTER TABLE agent_runs_moved RENAME TO agent_runs')
    expect((await stored(session.id)).runningSince).toBeNull()
    expect(await db.select().from(apiTokens).where(and(eq(apiTokens.sessionId, session.id), isNull(apiTokens.revokedAt)))).toEqual([])
  })

  it('leaves at startup a run this process started after it booted', async () => {
    const bootedAt = Date.now()
    build({ messages: [], hang: true })
    const { session } = await startChat()
    await until(() => runtime.calls.length === 1)
    await run(reconcileRuns(bootedAt - 1))
    expect((await stored(session.id)).runningSince).not.toBeNull()
    expect((await activities(session.id)).map(a => a.body)).not.toContain(RUN_ENDS.restarted)
    await run(stopRun('ana', 'acme', session.id))
  })

  it('ends at startup every run a restart cut off: an activity, the run cleared, tokens revoked, research as error', async () => {
    build({ messages: [], hang: true })
    const chat = await startChat()
    const research = await startChat('Q', 'research')
    await until(() => runtime.calls.length === 2)
    await app.dispose()
    // The app went away mid-run; another process starts over the same database.
    build([resultMessage()])
    const lingering = await app.runtime.runPromise(issueSessionToken(agentId, chat.session.id, Date.now() + 60_000))
    expect(lingering).toMatch(/^knbun_/)
    await run(reconcileRuns(Date.now() + 1))
    for (const id of [chat.session.id, research.session.id]) {
      expect((await activities(id)).at(-1)).toMatchObject({ kind: 'error', body: RUN_ENDS.restarted })
      expect((await stored(id)).runningSince).toBeNull()
    }
    expect((await stored(chat.session.id)).state).toBe('active')
    expect(await stored(research.session.id)).toMatchObject({ state: 'error', outcome: 'failed' })
    expect(await db.select().from(apiTokens).where(and(isNotNull(apiTokens.sessionId), isNull(apiTokens.revokedAt)))).toEqual([])
  })

  it('checks the /mcp URL once per process while it answers', async () => {
    for (let i = 0; i < 3; i++) {
      const { session } = await startChat()
      await settled(session.id)
    }
    expect(fetchCalls).toBe(1)
  })
})

// ---------------------------------------------------------------------------------------------
// How a run's `Ending` is reported to the evaluation hooks (M4 S4), and the per-kind tools.

describe('runOutcome (M4 S4)', () => {
  const settings = { maxTurns: 30, maxBudgetUsd: 1 }
  const outcomeOf = (ending: Ending, session: { kind: 'chat' | 'research' | 'evaluation', state: 'active' | 'error', summary: string | null } = { kind: 'evaluation', state: 'active', summary: null }) =>
    runOutcome(ending, describeEnding(ending, settings), session)
  const done = (overrides: Partial<Extract<RuntimeMessage, { type: 'result' }>> = {}): Ending => ({ type: 'done', result: resultMessage(overrides) as Extract<RuntimeMessage, { type: 'result' }> })

  it('maps a success to success', () => {
    expect(outcomeOf(done())).toEqual({ type: 'success' })
  })

  it('maps a person\'s Stop or revoke, and the timeout, to aborted', () => {
    expect(outcomeOf({ type: 'stopped', reason: 'Stopped by Ana', by: 'stop', actorName: 'Ana' })).toEqual({ type: 'aborted', by: 'stop', actorName: 'Ana' })
    expect(outcomeOf({ type: 'stopped', reason: 'Revoked by Ana', by: 'revoke', actorName: 'Ana' })).toEqual({ type: 'aborted', by: 'revoke', actorName: 'Ana' })
    expect(outcomeOf({ type: 'stopped', reason: 'Timed out after 10 minutes', by: 'timeout' })).toEqual({ type: 'aborted', by: 'timeout' })
  })

  it('maps the usage limit, every runtime error and the caps to error, with the plain reason', () => {
    expect(outcomeOf({ type: 'stopped', reason: RUN_ENDS.usageLimit, by: 'usageLimit' })).toEqual({ type: 'error', reason: RUN_ENDS.usageLimit })
    expect(outcomeOf({ type: 'failed', message: 'spawn failed' })).toEqual({ type: 'error', reason: 'The agent runtime failed: spawn failed' })
    expect(outcomeOf({ type: 'done', result: undefined })).toEqual({ type: 'error', reason: RUN_ENDS.unexpected })
    expect(outcomeOf(done({ subtype: 'error_max_turns', result: undefined }))).toEqual({ type: 'error', reason: 'Stopped at the turn limit (30 turns)' })
    expect(outcomeOf(done({ subtype: 'error_max_budget_usd', result: undefined }))).toEqual({ type: 'error', reason: 'Stopped at the run budget ($1)' })
  })

  it('maps an end from outside to error, except an evaluation a revoke already ended: aborted by revoke', () => {
    const outside: Ending = { type: 'stopped', reason: RUN_ENDS.endedOutside, by: 'endedOutside' }
    expect(outcomeOf(outside)).toEqual({ type: 'error', reason: RUN_ENDS.endedOutside })
    expect(outcomeOf(outside, { kind: 'chat', state: 'error', summary: 'Revoked by Ana' })).toEqual({ type: 'error', reason: RUN_ENDS.endedOutside })
    expect(outcomeOf(outside, { kind: 'evaluation', state: 'error', summary: 'Revoked by Ana' })).toEqual({ type: 'aborted', by: 'revoke', actorName: 'Ana' })
    expect(outcomeOf(outside, { kind: 'evaluation', state: 'error', summary: null })).toEqual({ type: 'aborted', by: 'revoke' })
  })
})

describe('runTools (M4 D23)', () => {
  it('gives an evaluation the idea tools and no code tools, a chat M3\'s list, and research M3\'s list plus propose_description (M5 S5)', () => {
    const evaluation = runTools('evaluation', false)
    expect(evaluation.tools).toEqual(['WebFetch', 'WebSearch'])
    expect(evaluation.allowedTools).toEqual(['WebFetch', 'WebSearch', ...EVALUATION_SESSION_TOOLS.map(name => `mcp__knbun__${name}`)])
    expect(runTools('chat', true).tools).toEqual(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])
    expect(runTools('research', false).allowedTools).toEqual(['WebFetch', 'WebSearch', ...SERVER_SESSION_TOOLS.map(name => `mcp__knbun__${name}`), 'mcp__knbun__propose_description'])
    expect(runTools('chat', false).allowedTools).not.toContain('mcp__knbun__submit_proposals')
    expect(runTools('chat', false).allowedTools).not.toContain('mcp__knbun__propose_description')
  })

  it('gives a coding session its working copy\'s code tools and no web tools (M6 D9)', () => {
    const coding = runTools('coding', true)
    expect(coding.tools).toEqual(['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'])
    expect(coding.allowedTools).toEqual([...coding.tools, ...CODING_SESSION_TOOLS.map(name => `mcp__knbun__${name}`)])
    expect(coding.allowedTools).not.toContain('mcp__knbun__create_doc')
  })
})

describe('the database files a coding run may not read (M6 review R1-001)', () => {
  it('names a local database file and its journals, wherever NUXT_DB_URL puts it', () => {
    expect(databaseFiles('file:/srv/knbun/data.db')).toEqual(['/srv/knbun/data.db', '/srv/knbun/data.db-wal', '/srv/knbun/data.db-shm', '/srv/knbun/data.db-journal'])
    expect(databaseFiles('file:.data/knbun.db')[0]).toBe(join(process.cwd(), '.data/knbun.db'))
    expect(databaseFiles('file:///srv/knbun/data.db?authToken=x')[0]).toBe('/srv/knbun/data.db')
    expect(databaseFiles('file://localhost/srv/knbun/data.db#x')[0]).toBe('/srv/knbun/data.db')
  })

  it('reads the URL as libsql does: any case of scheme, percent-decoded, never throwing (verify)', () => {
    expect(databaseFiles('FILE:/srv/knbun/data.db')[0]).toBe('/srv/knbun/data.db')
    expect(databaseFiles('file:/srv/sp%20ace.db')[0]).toBe('/srv/sp ace.db')
    expect(databaseFiles('file:///srv/enc%2Fslash.db')[0]).toBe('/srv/enc/slash.db')
    // Forms libsql refuses to open: nothing to keep from reading.
    expect(databaseFiles('file://db/x.db')).toEqual([])
    expect(databaseFiles('file:/srv/bad%zz.db')).toEqual([])
    expect(databaseFiles('file::memory:')).toEqual([])
    expect(databaseFiles(':memory:')).toEqual([])
  })

  it('names nothing for a remote database', () => {
    expect(databaseFiles('libsql://knbun.turso.io')).toEqual([])
    expect(databaseFiles(undefined)).toEqual([])
  })

  it('keeps a coding run\'s commands off them', () => {
    const sandbox = codingSandbox({ cwd: '/w', sessionDir: '/s/1', tmpDir: '/t/1', sessionsDir: '/s', denyRead: [], allowedHosts: [], databaseUrl: 'file:/srv/knbun/data.db' })
    expect(sandbox.denyRead).toEqual(expect.arrayContaining(['/srv/knbun/data.db', '/srv/knbun/data.db-wal']))
  })
})
