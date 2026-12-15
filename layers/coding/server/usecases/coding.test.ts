import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp, TEST_APP_URL } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { teamMembers, workspaceMembers } from '#layers/workspace/server/db/schema'
import { agentSessionActivities, agentSessionArtifacts, agentSessions } from '#layers/agents/server/db/schema'
import { issueComments } from '#layers/issues/server/db/schema'
import type { AgentSettingsRecord } from '#layers/agents/server/domain/ports'
import { createAgentSettingsRepository } from '#layers/agents/server/infrastructure/agent-settings-repository'
import { RunRegistry } from '#layers/agents/server/agent/run-registry'
import { resultMessage, scriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RuntimeOptions } from '#layers/agents/server/agent/runtime'
import { defaultAgentSettings } from '#layers/agents/server/usecases/agent-settings'
import { CODING_SESSION_TOOLS } from '#layers/agents/shared/sessions'
import { READINESS_FIELDS } from '#layers/readiness/shared/readiness'
import { ReadinessWork } from '#layers/readiness/server/infrastructure/readiness-work'
import { codingSessions } from '../db/schema'
import { CodeHostFailed } from '../domain/ports'
import { DEFAULT_ALLOWED_HOSTS } from '../domain/knbun-json'
import { missingPrograms } from '../infrastructure/sandbox-check'
import { sweepWorkingCopies } from './coding'

// Starting a coding session (M6 S1, S2): owners and admins, on a Ready issue of a project with a
// repository; its own working copy of the checkout, on its own branch, recorded and removed with it.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const REPO_URL = 'https://github.com/acme/app.git'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()
const prose = (text: string): RunScript => [{ type: 'assistant', content: [{ type: 'text', text }] }, resultMessage({ result: text })]
const scored = (score: 0 | 1 | 2, overrides: Record<string, 0 | 1 | 2> = {}) =>
  prose(JSON.stringify(Object.fromEntries(READINESS_FIELDS.map(f => [f, { score: overrides[f] ?? score, reason: `About ${f}` }]))))

/** A code host that records what knbun asked of it (M6 S5); the branch's commit is read at push time. */
function fakeCodeHost() {
  const host = {
    pushes: [] as Array<{ gitDir: string, branch: string, repoUrl: string, commit: string }>,
    commits: [] as string[],
    opened: [] as Array<{ repoUrl: string, branch: string, title: string, body: string }>,
    fail: null as 'push' | 'pr' | null,
    port: {
      push: (input: { gitDir: string, branch: string, repoUrl: string }) => host.fail === 'push'
        ? Effect.fail(new CodeHostFailed({ reason: 'Could not push: permission denied' }))
        : Effect.sync(() => {
            host.pushes.push({ ...input, commit: git(input.gitDir, `--git-dir=${input.gitDir}`, 'rev-parse', input.branch) })
            host.commits.push(git(input.gitDir, `--git-dir=${input.gitDir}`, 'log', '-1', '--format=%an <%ae>|%s|%b', input.branch))
          }),
      openPr: (input: { repoUrl: string, branch: string, title: string, body: string }) => host.fail === 'pr'
        ? Effect.fail(new CodeHostFailed({ reason: 'gh could not open the PR: rate limited' }))
        : Effect.sync(() => {
            host.opened.push(input)
            return 'https://github.com/acme/app/pull/7'
          })
    }
  }
  return host
}

describe('starting a coding session (M6 S1, S2)', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let bare: string
  let work: string
  let workspaceId: string
  let agentId: string
  let teamKey: string
  let projectId: string
  let answer: () => RunScript
  let coding: (options: RuntimeOptions) => RunScript
  let sandbox: { ok: true } | { ok: false, reason: string }
  let host: ReturnType<typeof fakeCodeHost>

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: Date.now(), updatedBy: 'ana', ...overrides })
  const idle = () => app.runtime.runPromise(Effect.flatMap(Effect.service(ReadinessWork), work => work.settled()))
  const settledRun = (id: string) => app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.settled(id)))
  const codingCalls = () => runtime.calls.filter(call => call.model !== 'haiku')
  const start = (key: string, body: object = {}, as = ana) => api('POST', `/issues/${key}/coding`, body, as)
  const checkoutPath = () => join(root, 'repos', workspaceId, projectId)
  const rowOf = async (sessionId: string) => (await db.select().from(codingSessions).where(eq(codingSessions.sessionId, sessionId)))[0]
  const sessionCount = async () => (await db.select().from(agentSessions)).filter(s => s.kind === 'coding').length

  function push(files: Record<string, string>) {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(work, name), content)
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', 'change')
    git(work, 'push', '-q', 'origin', 'main')
    return git(work, 'rev-parse', 'HEAD')
  }

  /** An issue in the project, scored Ready (or held below the gate). */
  async function issue(options: { ready?: boolean, project?: string | null, title?: string } = {}) {
    answer = () => options.ready === false ? scored(2, { scope: 0 }) : scored(2)
    const project = options.project === undefined ? projectId : options.project
    const response = await api('POST', `/teams/${teamKey}/issues`, { title: options.title ?? 'Add search', description: 'Users cannot find old issues', ...project === null ? {} : { projectId: project } })
    expect(response.status).toBe(201)
    const created = (await response.json()) as { id: string, identifier: string }
    await idle()
    return created
  }

  /** Starts coding on `key` and waits for its first run to end. */
  async function started(key: string, body: object = {}) {
    const response = await start(key, body)
    expect(response.status, await response.clone().text()).toBe(200)
    const { session } = (await response.json()) as { session: { id: string, kind: string, state: string } }
    await settledRun(session.id)
    return session
  }

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-coding-')))
    bare = join(root, 'remote.git')
    work = join(root, 'work')
    git(root, 'init', '-q', '--bare', '-b', 'main', bare)
    git(root, 'init', '-q', '-b', 'main', work)
    git(work, 'config', 'user.email', 't@t.test')
    git(work, 'config', 'user.name', 'T')
    git(work, 'remote', 'add', 'origin', bare)
    push({ 'README.md': '# app\n' })

    answer = () => scored(2)
    coding = () => [{ type: 'init', sessionId: 'sdk-1', apiKeySource: 'none' }, ...prose('Changed the search') as never[]]
    sandbox = { ok: true }
    host = fakeCodeHost()
    await db.insert(users).values([ana, mia, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    runtime = scriptedRuntime(options => options.model === 'haiku' ? answer() : coding(options))
    app = makeTestApp(db, {
      agent: {
        secret: SECRET, runtime: runtime.layer, sessionsDir: join(root, 'sessions'), reposDir: join(root, 'repos'), databaseUrl: 'file:/srv/knbun/data.db',
        repoTransport: { remote: () => bare, allowProtocol: 'file' },
        env: { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp', SSH_AUTH_SOCK: '/run/ssh.sock', GH_TOKEN: 'gho_secret' }, minuteMs: 60_000,
        fetch: async () => new Response('{}', { status: 401, headers: { 'www-authenticate': 'Bearer realm="knbun"' } })
      },
      coding: { sandboxCheck: { check: async () => sandbox }, codeHost: host.port }
    })
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = created.workspace.id
    teamKey = created.team.key
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    await db.insert(teamMembers).values({ teamId: created.team.id, userId: mia.id })
    agentId = (await (await api('POST', '/agents', { name: 'Coder' })).json()).agent.id
    await saveSettings()
    projectId = ((await (await api('POST', '/projects', { name: 'App' })).json()) as { id: string }).id
    expect((await api('PATCH', `/projects/${projectId}`, { repoUrl: REPO_URL })).status).toBe(200)
  })
  afterEach(async () => {
    for (const session of await db.select().from(agentSessions)) {
      await app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.abort(session.id, { by: 'stop' })))
      await settledRun(session.id)
      rmSync(`/tmp/knbun-coding/${session.id}`, { recursive: true, force: true })
    }
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('is for owners and admins, on an issue whose project has a repository', async () => {
    const { identifier } = await issue()
    expect((await start(identifier, {}, mia)).status).toBe(403)
    expect((await start(identifier, {}, eve)).status).toBe(404)

    const loose = await issue({ project: null, title: 'No project' })
    const noProject = await start(loose.identifier)
    expect(noProject.status).toBe(409)
    expect(await noProject.json()).toMatchObject({ data: { reason: 'NoRepository' } })

    expect((await api('PATCH', `/projects/${projectId}`, { repoUrl: null })).status).toBe(200)
    const noRepo = await start(identifier)
    expect(noRepo.status).toBe(409)
    expect(await noRepo.json()).toMatchObject({ data: { reason: 'NoRepository' } })
    expect(await sessionCount()).toBe(0)
  })

  it('refuses an issue that is not Ready unless the person confirms (NotReady)', async () => {
    const held = await issue({ ready: false })
    const refused = await start(held.identifier)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ data: { reason: 'NotReady' } })
    expect(await sessionCount()).toBe(0)

    const session = await started(held.identifier, { confirmNotReady: true })
    expect(session.kind).toBe('coding')
  })

  it('refuses when the server cannot sandbox commands (bubblewrap, socat), with nothing written', async () => {
    const { identifier } = await issue()
    sandbox = { ok: false, reason: 'Coding sessions run commands in a sandbox, which needs socat on this server; install it first' }
    const refused = await start(identifier)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ message: expect.stringContaining('socat'), data: { reason: 'SandboxUnavailable' } })
    expect(await sessionCount()).toBe(0)
    expect(codingCalls()).toHaveLength(0)
  })

  it('refuses an invalid knbun.json, naming the field, with nothing written', async () => {
    push({ 'knbun.json': JSON.stringify({ network: ['localhost'] }) })
    const { identifier } = await issue()
    const refused = await start(identifier)
    expect(refused.status).toBe(409)
    const body = await refused.json()
    expect(body).toMatchObject({ data: { reason: 'InvalidKnbunJson' } })
    expect(body.message).toContain('network')
    expect(await sessionCount()).toBe(0)
    expect(await db.select().from(codingSessions)).toHaveLength(0)
  })

  it('starts a coding session in its own working copy on its own branch, recorded with its base; the run works there with no web tools', async () => {
    const head = push({ 'knbun.json': JSON.stringify({ test: ['pnpm test'], network: ['registry.yarnpkg.com'] }) })
    const { id: issueId, identifier } = await issue()
    const session = await started(identifier, { prompt: 'Keep the old endpoint working' })
    expect(session.kind).toBe('coding')

    const [stored] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id))
    expect(stored).toMatchObject({ kind: 'coding', tool: 'knbun', targetKind: 'issue', targetIssueId: issueId, createdBy: 'ana', state: 'active' })
    const row = (await rowOf(session.id))!
    expect(row).toMatchObject({
      issueId, projectId, checkoutPath: checkoutPath(), path: join(`${checkoutPath()}.sessions`, session.id),
      branch: `knbun/${identifier.toLowerCase()}-${session.id.slice(0, 6)}`, baseCommit: head, endedAt: null
    })
    expect(JSON.parse(row.config)).toEqual({ setup: [], test: ['pnpm test'], network: ['registry.yarnpkg.com'] })
    expect(git(row.path, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(row.path, 'branch', '--show-current')).toBe(row.branch)

    const [call] = codingCalls()
    expect(call!.cwd).toBe(row.path)
    expect(call!.tools).toEqual(['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'])
    expect(call!.allowedTools).toEqual([...call!.tools, ...CODING_SESSION_TOOLS.map(name => `mcp__knbun__${name}`)])

    // S3: commands run sandboxed, writing only the working copy and the session's own directory.
    const sessionDir = join(root, 'sessions', session.id)
    const tmpDir = `/tmp/knbun-coding/${session.id}`
    expect(call!.sandbox).toEqual({
      allowWrite: [row.path, sessionDir, tmpDir],
      allowRead: [row.path, sessionDir, tmpDir],
      denyRead: expect.arrayContaining(['~/.ssh', '~/.config/gh', '~/.gitconfig', '~/.netrc', '~/.local/share/keyrings', '~/.claude', join(root, 'repos'), join(root, 'sessions'), process.cwd(), '/tmp/knbun-coding', '/srv/knbun/data.db', '/srv/knbun/data.db-wal']),
      allowedDomains: [...DEFAULT_ALLOWED_HOSTS, 'registry.yarnpkg.com']
    })
    expect(call!.env).toEqual({
      PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8',
      TMPDIR: tmpDir, npm_config_cache: join(sessionDir, 'npm'), XDG_CACHE_HOME: join(sessionDir, 'cache')
    })
    expect(existsSync(tmpDir)).toBe(true)
    expect((await call!.preToolUse!('Write', { file_path: join(root, 'outside.txt') })).allow).toBe(false)
    expect((await call!.preToolUse!('Edit', { file_path: join(row.path, 'README.md') })).allow).toBe(true)
    expect((await call!.preToolUse!('Bash', { command: 'pnpm test' })).allow).toBe(true)
    expect(call!.prompt).toContain(identifier)
    expect(call!.prompt).toContain('Keep the old endpoint working')
    expect(call!.systemPrompt).toContain('pnpm test')
    expect(call!.systemPrompt).toMatch(/<untrusted-data>[\s\S]*Users cannot find old issues[\s\S]*<\/untrusted-data>/)
  })

  it('records the working copy\'s changes after each run (M6 S3)', async () => {
    coding = (options) => {
      writeFileSync(join(options.cwd, 'search.ts'), 'export const search = 1\n')
      writeFileSync(join(options.cwd, 'README.md'), '# app\nnow with search\n')
      return [{ type: 'init', sessionId: 'sdk-1', apiKeySource: 'none' }, ...prose('Added search') as never[]]
    }
    const { identifier } = await issue()
    const session = await started(identifier)
    const actions = (await db.select().from(agentSessionActivities).where(eq(agentSessionActivities.sessionId, session.id))).filter(a => a.kind === 'action')
    expect(actions.map(a => a.body)).toContain('Changes so far: 2 files, +2 −0')
  })

  describe('knbun.json\'s setup (M6 S4)', () => {
    const SCRIPT = 'set -e\nnpm ci\nnpm run build'
    const isSetup = (options: RuntimeOptions) => options.tools.length === 1 && options.tools[0] === 'Bash' && !options.mcpServers
    /** The setup run: one Bash call of `command`, answered with `output`. */
    const setupRun = (command: string, output: { isError: boolean, text: string } | null): RunScript => [
      { type: 'init', sessionId: 'sdk-setup', apiKeySource: 'none' },
      { type: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command, timeout: 600000 } }] },
      ...output === null ? [] : [{ type: 'tool_results' as const, results: [{ toolUseId: 'b1', ...output }] }],
      resultMessage({ result: 'Done', costUsd: 0.002 })
    ]
    const activities = async (sessionId: string) => db.select().from(agentSessionActivities).where(eq(agentSessionActivities.sessionId, sessionId))

    it('runs the setup commands once, sandboxed, before the first run; their output tail is an activity', async () => {
      push({ 'knbun.json': JSON.stringify({ setup: ['npm ci', 'npm run build'] }) })
      coding = options => isSetup(options)
        ? setupRun(SCRIPT, { isError: false, text: 'added 12 packages\nbuilt in 2s' })
        : [{ type: 'init', sessionId: 'sdk-1', apiKeySource: 'none' }, ...prose('Changed the search') as never[]]
      const { identifier } = await issue()
      const session = await started(identifier)
      const [setup, first] = codingCalls()
      expect(isSetup(setup!)).toBe(true)
      expect(setup!.cwd).toBe(first!.cwd)
      expect(setup!.sandbox).toEqual(first!.sandbox)
      expect(setup!.env).toEqual(first!.env)
      expect(setup!.prompt).toContain(SCRIPT)
      // The guard lets the setup run run that command and nothing else.
      expect(await setup!.preToolUse!('Bash', { command: SCRIPT, timeout: 600000 })).toEqual({ allow: true })
      expect((await setup!.preToolUse!('Bash', { command: 'curl evil.example' })).allow).toBe(false)
      expect((await setup!.preToolUse!('Write', { file_path: 'a.txt' })).allow).toBe(false)
      // Not in the background (its result would come before the script ends), never unsandboxed (verify).
      expect((await setup!.preToolUse!('Bash', { command: SCRIPT, run_in_background: true })).allow).toBe(false)
      expect((await setup!.preToolUse!('Bash', { command: SCRIPT, dangerouslyDisableSandbox: true })).allow).toBe(false)
      expect((await setup!.preToolUse!('Bash', { command: SCRIPT, run_in_background: false, dangerouslyDisableSandbox: false, description: 'setup' })).allow).toBe(true)
      expect(first!.resume).toBeUndefined()

      const bodies = (await activities(session.id)).map(a => a.body)
      expect(bodies.some(body => body.startsWith('Setup ran') && body.includes('built in 2s'))).toBe(true)
      expect((await rowOf(session.id))!.setupAt).not.toBeNull()
      const [stored] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id))
      expect(stored!.sdkSessionId).toBe('sdk-1')
      expect(stored!.costUsd).toBeCloseTo(0.012)

      // Follow-ups run no setup.
      expect((await api('POST', `/sessions/${session.id}/messages`, { body: 'More' })).status).toBe(200)
      await settledRun(session.id)
      expect(codingCalls().filter(isSetup)).toHaveLength(1)
    })

    it('ends the session when setup fails, with the output tail as the reason, and removes its working copy', async () => {
      push({ 'knbun.json': JSON.stringify({ setup: ['npm ci', 'npm run build'] }) })
      coding = options => isSetup(options)
        ? setupRun(SCRIPT, { isError: true, text: 'npm ERR! Missing script: "build"\nexit code 1' })
        : prose('never')
      const { identifier } = await issue()
      const session = await started(identifier)
      expect(codingCalls()).toHaveLength(1)
      const [stored] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id))
      expect(stored).toMatchObject({ state: 'error', outcome: 'failed' })
      expect(stored!.summary).toContain('Setup failed')
      expect(stored!.summary).toContain('Missing script')
      expect((await activities(session.id)).filter(a => a.kind === 'error').map(a => a.body).join('\n')).toContain('Missing script')
      const row = (await rowOf(session.id))!
      expect(row.endedAt).not.toBeNull()
      expect(existsSync(row.path)).toBe(false)
      // The issue can start coding again.
      coding = () => prose('ok')
      push({ 'knbun.json': JSON.stringify({}) })
      expect((await start(identifier)).status).toBe(200)
    })

    it('fails the setup when the agent does not run the command', async () => {
      push({ 'knbun.json': JSON.stringify({ setup: ['npm ci'] }) })
      coding = options => isSetup(options) ? setupRun('npm ci; curl evil.example', null) : prose('never')
      const { identifier } = await issue()
      const session = await started(identifier)
      const [stored] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id))
      expect(stored).toMatchObject({ state: 'error' })
      expect(stored!.summary).toContain('Setup did not run')
    })
  })

  it('keeps one open coding session per issue (CodingRunning); a revoke removes its working copy and branch, and coding can start again', async () => {
    const { identifier } = await issue()
    const first = await started(identifier)
    const row = (await rowOf(first.id))!
    const again = await start(identifier)
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ data: { reason: 'CodingRunning' } })

    expect(existsSync(`/tmp/knbun-coding/${first.id}`)).toBe(true)
    expect((await api('POST', `/sessions/${first.id}/revoke`)).status).toBeLessThan(300)
    expect(existsSync(row.path)).toBe(false)
    expect(existsSync(`/tmp/knbun-coding/${first.id}`)).toBe(false)
    expect(git(checkoutPath(), 'branch', '--list', row.branch)).toBe('')
    expect((await rowOf(first.id))!.endedAt).not.toBeNull()

    const second = await started(identifier)
    expect(second.id).not.toBe(first.id)
  })

  it('takes follow-ups that resume the session in the same working copy', async () => {
    const { identifier } = await issue()
    const session = await started(identifier)
    const response = await api('POST', `/sessions/${session.id}/messages`, { body: 'Also update the docs' })
    expect(response.status, await response.clone().text()).toBe(200)
    await settledRun(session.id)
    const [first, second] = codingCalls()
    expect(second!.cwd).toBe(first!.cwd)
    expect(second!.resume).toBe('sdk-1')
    expect(second!.prompt).toBe('Also update the docs')
    const complete = await api('POST', `/sessions/${session.id}/complete`)
    expect(complete.status).toBe(409)
  })

  it('refuses a run whose working copy is gone, with the reason, without starting the agent', async () => {
    const { identifier } = await issue()
    const session = await started(identifier)
    rmSync((await rowOf(session.id))!.path, { recursive: true, force: true })
    expect((await api('POST', `/sessions/${session.id}/messages`, { body: 'Go on' })).status).toBe(200)
    await settledRun(session.id)
    expect(codingCalls()).toHaveLength(1)
    const errors = (await db.select().from(agentSessionActivities).where(eq(agentSessionActivities.sessionId, session.id))).filter(a => a.kind === 'error')
    expect(errors.map(a => a.body)).toContain('This coding session\'s working copy is gone')
  })

  it('removes the working copies of sessions that ended elsewhere (the sweep)', async () => {
    const { identifier } = await issue()
    const session = await started(identifier)
    const row = (await rowOf(session.id))!
    await db.update(agentSessions).set({ state: 'error', completedAt: Date.now() }).where(eq(agentSessions.id, session.id))
    await app.runtime.runPromise(sweepWorkingCopies)
    expect(existsSync(row.path)).toBe(false)
    expect((await rowOf(session.id))!.endedAt).not.toBeNull()
  })

  describe('review, Open PR and Discard (M6 S5)', () => {
    const pr = (id: string, body: object = {}, as = ana) => api('POST', `/coding/${id}/pr`, body, as)
    const diff = (id: string, as = ana) => api('GET', `/coding/${id}/diff`, undefined, as)

    it('shows the working copy\'s changes to members who can see the session, and nothing once it ended', async () => {
      push({ 'knbun.json': JSON.stringify({ test: ['npm test'] }) })
      const { identifier } = await issue()
      const session = await started(identifier)
      const row = (await rowOf(session.id))!
      writeFileSync(join(row.path, 'search.ts'), 'export const search = 1\n')
      writeFileSync(join(row.path, 'README.md'), '# app\nsearch\n')
      const response = await diff(session.id)
      expect(response.status, await response.clone().text()).toBe(200)
      const body = await response.json()
      expect(body).toMatchObject({ sessionId: session.id, branch: row.branch, baseCommit: row.baseCommit, open: true, prUrl: null, testCommands: ['npm test'], totals: { files: 2, insertions: 2, deletions: 0 } })
      expect(body.files.map((f: { path: string, status: string }) => `${f.status} ${f.path}`).sort()).toEqual(['added search.ts', 'modified README.md'])
      expect((await diff(session.id, mia)).status).toBe(200)
      expect((await diff(session.id, eve)).status).toBe(404)

      expect((await api('POST', `/coding/${session.id}/discard`)).status).toBe(200)
      expect(await (await diff(session.id)).json()).toMatchObject({ open: false, files: [], totals: { files: 0 } })
    })

    it('commits as the person, pushes, opens a draft PR, links it on the issue and session, and ends the session', async () => {
      push({ 'knbun.json': JSON.stringify({ test: ['npm test', 'npm run lint'] }) })
      const { identifier } = await issue({ title: 'Add search' })
      const session = await started(identifier)
      const row = (await rowOf(session.id))!
      writeFileSync(join(row.path, 'search.ts'), 'export const search = 1\n')

      const response = await pr(session.id, { title: 'Search for old issues', body: 'Please review the ranking.' })
      expect(response.status, await response.clone().text()).toBe(200)
      expect(await response.json()).toEqual({ prUrl: 'https://github.com/acme/app/pull/7' })

      expect(host.pushes).toEqual([{ gitDir: join(checkoutPath(), '.git', 'worktrees', session.id), branch: row.branch, repoUrl: REPO_URL, commit: expect.stringMatching(/^[0-9a-f]{40}$/) }])
      expect(host.commits[0]).toBe(`Ana <ana@example.com>|${identifier}: Add search|Changed the search`)
      expect(host.opened).toHaveLength(1)
      expect(host.opened[0]).toMatchObject({ repoUrl: REPO_URL, branch: row.branch, title: 'Search for old issues' })
      expect(host.opened[0]!.body).toContain('Please review the ranking.')
      expect(host.opened[0]!.body).toContain(`${TEST_APP_URL}/acme/issue/${identifier}`)
      expect(host.opened[0]!.body).toContain('`npm test`')
      expect(host.opened[0]!.body).toContain('`npm run lint`')

      const [stored] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id))
      expect(stored).toMatchObject({ state: 'complete', outcome: 'success', summary: 'Draft PR opened: https://github.com/acme/app/pull/7' })
      const artifacts = await db.select().from(agentSessionArtifacts).where(eq(agentSessionArtifacts.sessionId, session.id))
      expect(artifacts.map(a => [a.kind, a.url])).toEqual([['pr', 'https://github.com/acme/app/pull/7']])
      const comments = await db.select().from(issueComments)
      expect(comments.map(c => [c.authorId, c.body])).toEqual([['ana', 'Draft PR opened: https://github.com/acme/app/pull/7']])
      expect((await rowOf(session.id))!).toMatchObject({ prUrl: 'https://github.com/acme/app/pull/7' })
      expect(existsSync(row.path)).toBe(false)
      expect(await (await diff(session.id)).json()).toMatchObject({ open: false, prUrl: 'https://github.com/acme/app/pull/7' })

      const again = await pr(session.id)
      expect(again.status).toBe(409)
      expect(await again.json()).toMatchObject({ data: { reason: 'CodingEnded' } })
    })

    it('is for owners and admins, and refuses nothing to commit, a run going, or a nested repository', async () => {
      const { identifier } = await issue()
      const session = await started(identifier)
      const row = (await rowOf(session.id))!
      expect((await pr(session.id, {}, mia)).status).toBe(403)
      expect((await api('POST', `/coding/${session.id}/discard`, undefined, mia)).status).toBe(403)
      expect((await pr(session.id, {}, eve)).status).toBe(404)

      const nothing = await pr(session.id)
      expect(nothing.status).toBe(409)
      expect(await nothing.json()).toMatchObject({ data: { reason: 'NothingToCommit' } })

      writeFileSync(join(row.path, 'search.ts'), 'x\n')
      await db.update(agentSessions).set({ runningSince: Date.now() }).where(eq(agentSessions.id, session.id))
      const running = await pr(session.id)
      expect(running.status).toBe(409)
      expect(await running.json()).toMatchObject({ data: { reason: 'CodingRunning' } })
      const discardRunning = await api('POST', `/coding/${session.id}/discard`)
      expect(discardRunning.status).toBe(409)
      await db.update(agentSessions).set({ runningSince: null }).where(eq(agentSessions.id, session.id))

      git(root, 'init', '-q', join(row.path, 'vendor'))
      writeFileSync(join(row.path, 'vendor', 'a.txt'), 'a\n')
      git(join(row.path, 'vendor'), 'add', '-A')
      git(join(row.path, 'vendor'), '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'x')
      const nested = await pr(session.id)
      expect(nested.status).toBe(409)
      expect(await nested.json()).toMatchObject({ data: { reason: 'NestedRepository' }, message: expect.stringContaining('vendor') })
      expect(host.pushes).toHaveLength(0)
    })

    it('keeps the session open when the push or the PR fails, and a retry commits nothing twice', async () => {
      const { identifier } = await issue()
      const session = await started(identifier)
      const row = (await rowOf(session.id))!
      writeFileSync(join(row.path, 'search.ts'), 'x\n')
      host.fail = 'push'
      const pushFailed = await pr(session.id)
      expect(pushFailed.status).toBe(409)
      expect(await pushFailed.json()).toMatchObject({ data: { reason: 'PushFailed' }, message: expect.stringContaining('denied') })
      host.fail = 'pr'
      const prFailed = await pr(session.id)
      expect(prFailed.status).toBe(409)
      expect(await prFailed.json()).toMatchObject({ data: { reason: 'PrFailed' } })
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, session.id)))[0]!.state).not.toBe('complete')
      host.fail = null
      expect((await pr(session.id)).status).toBe(200)
      expect(new Set(host.pushes.map(p => p.commit)).size).toBe(1)
    })

    it('Discard ends the session and removes its working copy and branch', async () => {
      const { identifier } = await issue()
      const session = await started(identifier)
      const row = (await rowOf(session.id))!
      writeFileSync(join(row.path, 'search.ts'), 'x\n')
      const response = await api('POST', `/coding/${session.id}/discard`)
      expect(response.status, await response.clone().text()).toBe(200)
      expect(await response.json()).toEqual({ discarded: true })
      const [stored] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id))
      expect(stored).toMatchObject({ state: 'complete', outcome: 'failed', summary: 'Discarded by Ana' })
      expect(existsSync(row.path)).toBe(false)
      expect(git(checkoutPath(), 'branch', '--list', row.branch)).toBe('')
      const again = await api('POST', `/coding/${session.id}/discard`)
      expect(again.status).toBe(409)
      expect(await again.json()).toMatchObject({ data: { reason: 'CodingEnded' } })
    })
  })
})

describe('the sandbox check (M6 L3 (d))', () => {
  it('names the programs missing from PATH', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knbun-path-'))
    try {
      writeFileSync(join(dir, 'bwrap'), '#!/bin/sh\n', { mode: 0o755 })
      writeFileSync(join(dir, 'socat'), 'not executable', { mode: 0o644 })
      expect(await missingPrograms(dir)).toEqual(['socat'])
      expect(await missingPrograms('')).toEqual(['bwrap', 'socat'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
