import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Cause, Clock, Effect, Exit } from 'effect'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { clockAt } from '#layers/core/server/clock'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { apiTokens, users } from '#layers/auth/server/db/schema'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import { issues } from '#layers/issues/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { STALE_IDLE_MS, STALE_PENDING_MS } from '../../shared/sessions'
import { SessionLimits } from '../domain/ports'
import { agentSessions } from '../db/schema'
import { createSessionRepository } from '../infrastructure/session-repository'
import { createAgent, removeAgent } from './agents'
import {
  attachSessionArtifact, authorizeSessionCall, completeSession, createSession, getSession, listSessions,
  postSessionActivity, revokeSession
} from './sessions'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

describe('agent sessions (S2, S3, S5)', () => {
  let app: App
  let db: Db
  let now: number
  let limits: { openPerWorkspace: number, activitiesPerSession: number, artifactsPerSession: number }
  let agentId: string
  let projectId: string
  let identifier: string

  let announced: { workspaceId: string, sessionId: string, projectId: string | null }[]
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(
    Effect.provide(liveUpdatesFrom({
      revoke: () => {},
      workspaceEvents: { publish: () => {} },
      sessionsEvents: (workspaceId, change) => announced.push({ workspaceId, ...change })
    })),
    Effect.provideService(Clock.Clock, clockAt(() => now)),
    Effect.provideService(SessionLimits, SessionLimits.of(limits))
  ) as Effect.Effect<A, E, never>
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => app.runtime.runPromise(provide(effect) as never) as Promise<A>
  /** The failure's tag and message. */
  const failure = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const exit = await app.runtime.runPromiseExit(provide(effect) as never)
    if (Exit.isSuccess(exit)) {
      throw new Error('expected a failure')
    }
    const error = Cause.squash(exit.cause) as { _tag: string, message: string }
    return `${error._tag}: ${error.message}`
  }
  const api = async (method: string, path: string, body?: Record<string, unknown>) => {
    const response = await callApi(app, method, `/api/workspaces/acme${path}`, { body, as: ana })
    expect(response.status, await response.clone().text()).toBeLessThan(300)
    return (response.status === 204 ? {} : await response.json()) as Record<string, unknown> & { id: string, identifier: string }
  }
  const open = (target: { issue: string } | { project: string } = { issue: identifier }, actor = 'ana') =>
    run(createSession(actor, 'acme', { target, agentId, tool: 'claude-code' }))
  const stored = async (id: string) => (await db.select().from(agentSessions).where(eq(agentSessions.id, id)))[0]!

  afterEach(() => app.dispose())

  beforeEach(async () => {
    db = await createTestDb()
    now = Date.UTC(2026, 11, 13, 9)
    limits = { openPerWorkspace: 200, activitiesPerSession: 500, artifactsPerSession: 50 }
    announced = []
    await db.insert(users).values([ana, mia, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    const workspaces = createWorkspaceRepository(db)
    const { workspace } = await createWorkspace({ workspaces }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: 'mia', role: 'member' })
    app = makeTestApp(db)
    agentId = (await run(createAgent('ana', 'acme', { name: 'Claude' }))).agent.id
    projectId = (await api('POST', '/projects', { name: 'Launch' })).id
    identifier = (await api('POST', '/teams/ACM/issues', { title: 'Write the welcome email', projectId })).identifier
  })

  it('opens a pending session acting as the agent, with a token bound to it', async () => {
    const { session, token } = await open()

    expect(session).toMatchObject({
      state: 'pending', targetKind: 'issue', targetLabel: identifier, issue: identifier, projectId,
      agent: { id: agentId, name: 'Claude' }, createdBy: { id: 'ana', name: 'Ana' }, tool: 'claude-code',
      createdAt: now, lastCallAt: now, expiresAt: now + 12 * 3_600_000, activityCount: 0, lastActivity: null
    })
    expect(await run(authenticateToken(token))).toEqual({ userId: agentId, sessionId: session.id })
    expect((await open({ project: projectId })).session).toMatchObject({ targetKind: 'project', targetLabel: 'Launch', issue: null, projectId })
  })

  it('lets only owners and admins open and revoke sessions', async () => {
    const { session } = await open()
    expect(await failure(createSession('mia', 'acme', { target: { project: projectId }, agentId, tool: 'codex' }))).toMatch(/^Forbidden/)
    expect(await failure(revokeSession('mia', 'acme', session.id))).toMatch(/^Forbidden/)
    expect(await failure(createSession('eve', 'acme', { target: { project: projectId }, agentId, tool: 'codex' }))).toMatch(/^NotFound/)
  })

  it('refuses an agentId that is not an agent of this workspace', async () => {
    const evilAgent = (await run(createAgent('eve', 'evil', { name: 'Imp' }))).agent.id
    const removed = (await run(createAgent('ana', 'acme', { name: 'Gone' }))).agent.id
    await run(removeAgent('ana', 'acme', removed))
    for (const bad of ['ana', 'nobody', evilAgent, removed]) {
      expect(await failure(createSession('ana', 'acme', { target: { project: projectId }, agentId: bad, tool: 'claude-code' }))).toBe('NotFound: Agent not found')
    }
  })

  it('refuses a target in the trash, of another workspace, or that the agent can\'t see', async () => {
    const evilProject = (await (await callApi(app, 'POST', '/api/workspaces/evil/projects', { body: { name: 'X' }, as: eve })).json() as { id: string }).id
    expect(await failure(createSession('ana', 'acme', { target: { project: evilProject }, agentId, tool: 'claude-code' }))).toMatch(/^NotFound/)
    expect(await failure(createSession('ana', 'acme', { target: { issue: 'EVI-1' }, agentId, tool: 'claude-code' }))).toMatch(/^NotFound/)

    const trashed = (await api('POST', '/teams/ACM/issues', { title: 'Old' })).identifier
    await api('DELETE', `/issues/${trashed}`)
    expect(await failure(createSession('ana', 'acme', { target: { issue: trashed }, agentId, tool: 'claude-code' }))).toBe(`NotFound: ${trashed} is in the trash`)

    // A team made after the agent: the agent isn't in it.
    await api('POST', '/teams', { name: 'Design', key: 'DES' })
    const design = (await api('POST', '/teams/DES/issues', { title: 'Logo' })).identifier
    expect(await failure(createSession('ana', 'acme', { target: { issue: design }, agentId, tool: 'claude-code' })))
      .toBe('Conflict: Claude is not in team DES; add it to the team first')
  })

  it('runs a session: start, activities, input, artifacts, completion; then refuses writes', async () => {
    const { session, token } = await open()

    expect((await run(authorizeSessionCall(session.id))).state).toBe('active')
    await run(postSessionActivity(session.id, { kind: 'thought', body: 'Reading the spec' }))
    await run(postSessionActivity(session.id, { kind: 'elicitation', body: 'Which sender address?' }))
    expect((await run(getSession('ana', 'acme', session.id))).state).toBe('awaitingInput')

    // Neither an artifact nor any other call answers the question.
    await run(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'pr', url: 'https://github.com/acme/app/pull/7', title: 'Welcome email' }))
    await run(authorizeSessionCall(session.id))
    expect((await run(getSession('ana', 'acme', session.id))).state).toBe('awaitingInput')

    await run(postSessionActivity(session.id, { kind: 'response', body: 'Using hello@acme.test' }))
    await run(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'issue', issue: identifier.toLowerCase() }))
    await run(completeSession(session.id, { summary: 'Sent the PR.' }))

    const detail = await run(getSession('ana', 'acme', session.id))
    expect(detail).toMatchObject({ state: 'complete', summary: 'Sent the PR.', outcome: 'success', completedAt: now, activityCount: 3, artifactCount: 2 })
    expect(detail.activities.map(a => a.kind)).toEqual(['thought', 'elicitation', 'response'])
    expect(detail.artifacts.map(a => [a.kind, a.url ?? a.issue])).toEqual([['pr', 'https://github.com/acme/app/pull/7'], ['issue', identifier]])
    expect(detail.lastActivity).toMatchObject({ kind: 'response' })

    expect(await failure(postSessionActivity(session.id, { kind: 'thought', body: 'more' }))).toBe('Conflict: This session has ended')
    expect(await failure(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'link', url: 'https://x.test' }))).toBe('Conflict: This session has ended')
    expect(await failure(completeSession(session.id, { summary: 'again' }))).toBe('Conflict: This session has ended')
    expect(await failure(authenticateToken(token))).toMatch(/^Unauthorized/)
    // Open, start, three activities, two artifacts, complete: each told every tab (S6).
    expect(announced).toHaveLength(8)
    expect(announced.every(a => a.sessionId === session.id && a.projectId === projectId && a.workspaceId === announced[0]!.workspaceId)).toBe(true)
  })

  it('lets exactly one of two concurrent completions win (compare-and-set)', async () => {
    const { session } = await open()
    const results = await Promise.allSettled([
      run(completeSession(session.id, { summary: 'first' })),
      run(completeSession(session.id, { summary: 'second' }))
    ])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ message: 'This session has ended' })
    expect((await stored(session.id)).summary).toMatch(/^(first|second)$/)
  })

  it('records a racing activity only if its call succeeded, and always ends complete', async () => {
    for (let i = 0; i < 5; i++) {
      const { session } = await open()
      const [activity] = await Promise.allSettled([
        run(postSessionActivity(session.id, { kind: 'thought', body: 'racing' })),
        run(completeSession(session.id, { summary: 'done' }))
      ])
      const detail = await run(getSession('ana', 'acme', session.id))
      expect(detail.state).toBe('complete')
      expect(detail.activities).toHaveLength(activity.status === 'fulfilled' ? 1 : 0)
    }
  })

  it('lists by newest activity, and writing a session stale doesn\'t move it', async () => {
    const a = (await open()).session
    const b = (await open({ project: projectId })).session
    await run(postSessionActivity(a.id, { kind: 'thought', body: 'a' }))
    await run(postSessionActivity(b.id, { kind: 'thought', body: 'b' }))
    now += 3 * 3_600_000
    await run(postSessionActivity(b.id, { kind: 'thought', body: 'b again' }))
    now += STALE_IDLE_MS - 3 * 3_600_000 + 1
    const order = async () => (await run(listSessions('ana', 'acme', {}))).map(s => `${s.id === a.id ? 'a' : 'b'}:${s.state}`)
    expect(await order()).toEqual(['b:active', 'a:stale'])
    now += 1000
    expect(await order()).toEqual(['b:active', 'a:stale'])
    // A plain call or the first call is not an activity: it doesn't reorder.
    await run(authorizeSessionCall(b.id))
    expect(await order()).toEqual(['b:active', 'a:stale'])
  })

  it('refuses a write from a state that has moved: transition false, addActivity moved, nothing inserted', async () => {
    const { session } = await open()
    const repository = createSessionRepository(db)
    expect(await repository.transition(session.id, 'active', { state: 'complete', at: now, completed: true })).toBe(false)
    expect(await repository.addActivity(session.id, 'active', 'active', { id: 'a1', kind: 'thought', body: 'x', createdAt: now }, 500)).toBe('moved')
    expect(await repository.activities(session.id)).toEqual([])
    expect((await stored(session.id)).state).toBe('pending')
  })

  it('stores a failed outcome on a completed session', async () => {
    const { session } = await open()
    await run(completeSession(session.id, { summary: 'Blocked on access.', outcome: 'failed' }))
    expect(await run(getSession('ana', 'acme', session.id))).toMatchObject({ state: 'complete', outcome: 'failed' })
  })

  it('checks activities and artifacts', async () => {
    const { session } = await open()
    expect(await failure(postSessionActivity(session.id, { kind: 'thought', body: '  ' }))).toMatch(/^Invalid/)
    expect(await failure(postSessionActivity(session.id, { kind: 'thought', body: 'x'.repeat(4001) }))).toMatch(/^Invalid/)
    expect(await failure(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'pr', url: 'http://github.com/a/b/pull/1' }))).toMatch(/^Invalid/)
    expect(await failure(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'link' }))).toMatch(/^Invalid/)
    expect(await failure(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'issue', issue: 'EVI-1' }))).toMatch(/^NotFound/)
    expect(await failure(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'document', document: 'nope' }))).toMatch(/^NotFound/)
    expect(await failure(completeSession(session.id, { summary: '' }))).toMatch(/^Invalid/)
  })

  it('caps activities, artifacts and open sessions (a stale one not counted)', async () => {
    limits = { openPerWorkspace: 1, activitiesPerSession: 2, artifactsPerSession: 1 }
    const { session } = await open()
    await run(postSessionActivity(session.id, { kind: 'thought', body: '1' }))
    await run(postSessionActivity(session.id, { kind: 'thought', body: '2' }))
    expect(await failure(postSessionActivity(session.id, { kind: 'thought', body: '3' }))).toMatch(/^Conflict: This session has 2 activities/)
    await run(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'link', url: 'https://a.test' }))
    expect(await failure(attachSessionArtifact(session.id, agentId, 'acme', { kind: 'link', url: 'https://b.test' }))).toMatch(/^Conflict: This session has 1 artifacts/)

    expect(await failure(createSession('ana', 'acme', { target: { project: projectId }, agentId, tool: 'claude-code' }))).toMatch(/^Conflict: This workspace has 1 open agent sessions/)
    // The refused session's token (issued first) is revoked: only the first session's works.
    const live = await db.select().from(apiTokens).where(and(isNotNull(apiTokens.sessionId), isNull(apiTokens.revokedAt)))
    expect(live.map(t => t.sessionId)).toEqual([session.id])
    now += STALE_IDLE_MS
    expect((await open({ project: projectId })).session.state).toBe('pending')
  })

  it('counts an old open server session against the cap and never writes it stale (M3 S4)', async () => {
    limits = { ...limits, openPerWorkspace: 1 }
    const repository = createSessionRepository(db)
    expect(await repository.create({
      id: 'server-1', workspaceId: (await stored((await open()).session.id)).workspaceId, agentId, createdBy: 'ana',
      targetKind: 'project', targetLabel: 'Launch', targetIssueId: null, teamId: null, projectId,
      tool: 'knbun', kind: 'chat', model: 'sonnet', createdAt: now, expiresAt: now + 1
    }, 2, now)).toBe(true)
    await db.delete(agentSessions).where(eq(agentSessions.tool, 'claude-code'))
    now += 100 * STALE_IDLE_MS

    expect(await failure(createSession('ana', 'acme', { target: { project: projectId }, agentId, tool: 'claude-code' }))).toMatch(/^Conflict: This workspace has 1 open agent sessions/)
    const [listed] = await run(listSessions('ana', 'acme', {}))
    expect(listed).toMatchObject({ id: 'server-1', state: 'pending', tool: 'knbun', kind: 'chat', running: false, costUsd: 0, turns: 0 })
    expect((await stored('server-1')).state).toBe('pending')
  })

  it('writes stale on list, filters by the effective state, and refuses a stale session\'s token with 401', async () => {
    const idle = await open()
    await run(authorizeSessionCall(idle.session.id))
    const fresh = await open({ project: projectId })
    now += STALE_PENDING_MS
    // `fresh` is pending and an hour old: stale. `idle` was active an hour ago: still active.
    expect((await run(listSessions('ana', 'acme', { state: 'stale' }))).map(s => s.id)).toEqual([fresh.session.id])
    expect((await stored(fresh.session.id)).state).toBe('stale')
    expect(await failure(authenticateToken(fresh.token))).toMatch(/^Unauthorized/)

    now += STALE_IDLE_MS
    expect((await run(listSessions('ana', 'acme', { state: 'active' }))).map(s => s.id)).toEqual([])
    expect(await failure(authorizeSessionCall(idle.session.id))).toBe('Unauthorized: This session has ended')
    expect((await stored(idle.session.id)).state).toBe('stale')
    expect(await failure(authenticateToken(idle.token))).toMatch(/^Unauthorized/)
  })

  it('writes last_call_at at most once a minute, starting a pending session at once', async () => {
    const { session } = await open()
    now += 5_000
    await run(authorizeSessionCall(session.id))
    expect(await stored(session.id)).toMatchObject({ state: 'active', lastCallAt: now })
    now += 30_000
    await run(authorizeSessionCall(session.id))
    expect((await stored(session.id)).lastCallAt).toBe(now - 30_000)
    now += 30_000
    await run(authorizeSessionCall(session.id))
    expect((await stored(session.id)).lastCallAt).toBe(now)
  })

  it('revokes a session: error with who did it, token refused', async () => {
    const { session, token } = await open()
    await run(revokeSession('ana', 'acme', session.id))
    expect(await run(getSession('ana', 'acme', session.id))).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
    expect(await failure(authenticateToken(token))).toMatch(/^Unauthorized/)
    expect(await failure(revokeSession('ana', 'acme', session.id))).toBe('Conflict: This session has ended')
  })

  it('ends an agent\'s open sessions when the agent is removed', async () => {
    const { session } = await open()
    await run(removeAgent('ana', 'acme', agentId))
    expect(await run(getSession('ana', 'acme', session.id))).toMatchObject({ state: 'error', summary: 'The agent was removed' })
  })

  it('keeps a session after its target is purged or its project deleted', async () => {
    const issueSession = (await open()).session
    const projectSession = (await open({ project: projectId })).session
    await api('DELETE', `/issues/${identifier}`)
    // The trash purge's hard delete (the only issues in the database are ACM's).
    await db.delete(issues).where(eq(issues.number, Number(identifier.split('-')[1])))
    await api('DELETE', `/projects/${projectId}`)

    const listed = await run(listSessions('ana', 'acme', {}))
    expect(listed.find(s => s.id === issueSession.id)).toMatchObject({ issue: null, targetLabel: identifier, projectId: null })
    expect(listed.find(s => s.id === projectSession.id)).toMatchObject({ projectId: null, targetLabel: 'Launch' })
  })

  it('keeps the project it was opened in when its issue moves', async () => {
    const { session } = await open()
    const other = (await api('POST', '/projects', { name: 'Site' })).id
    await api('PATCH', `/issues/${identifier}`, { projectId: other })
    expect((await run(listSessions('ana', 'acme', { projectId }))).map(s => s.id)).toEqual([session.id])
  })

  it('shows an issue session only to members of its team, also once the issue is purged', async () => {
    const issueSession = (await open()).session
    const projectSession = (await open({ project: projectId })).session

    expect((await run(listSessions('mia', 'acme', {}))).map(s => s.id)).toEqual([projectSession.id])
    expect(await failure(getSession('mia', 'acme', issueSession.id))).toMatch(/^NotFound/)
    expect(await failure(getSession('eve', 'acme', projectSession.id))).toMatch(/^NotFound/)

    await api('DELETE', `/issues/${identifier}`)
    await db.delete(issues).where(eq(issues.number, Number(identifier.split('-')[1])))
    expect((await run(listSessions('mia', 'acme', {}))).map(s => s.id)).toEqual([projectSession.id])
  })

  it('shows an idea-target session to every member of the workspace, like the idea itself (M4 S1)', async () => {
    const repository = createSessionRepository(db)
    const { workspaceId } = await stored((await open()).session.id)
    expect(await repository.create({
      id: 'evaluation-1', workspaceId, agentId, createdBy: 'ana', targetKind: 'idea', targetLabel: 'Try htmx', targetIssueId: null, targetIdeaId: 'idea-1',
      teamId: null, projectId: null, tool: 'knbun', kind: 'evaluation', model: 'sonnet', createdAt: now, expiresAt: now + 1
    }, 200, now)).toBe(true)

    expect((await run(listSessions('mia', 'acme', {}))).map(s => [s.id, s.targetKind, s.targetLabel])).toEqual([['evaluation-1', 'idea', 'Try htmx']])
    expect(await run(getSession('mia', 'acme', 'evaluation-1'))).toMatchObject({ kind: 'evaluation', targetKind: 'idea', targetLabel: 'Try htmx', projectId: null })
    // Another workspace's member still does not.
    expect(await failure(getSession('eve', 'acme', 'evaluation-1'))).toMatch(/^NotFound/)
    // A plain member may read it, but only owners and admins revoke it.
    expect(await failure(revokeSession('mia', 'acme', 'evaluation-1'))).toMatch(/^Forbidden/)
  })

  it('revokes an idle evaluation session as error, reporting nothing to the agents layer when no ideas layer listens', async () => {
    const repository = createSessionRepository(db)
    const { workspaceId } = await stored((await open()).session.id)
    await repository.create({
      id: 'evaluation-2', workspaceId, agentId, createdBy: 'ana', targetKind: 'idea', targetLabel: 'Try htmx', targetIssueId: null, targetIdeaId: 'idea-2',
      teamId: null, projectId: null, tool: 'knbun', kind: 'evaluation', model: 'sonnet', createdAt: now, expiresAt: now + 1
    }, 200, now)
    await run(revokeSession('ana', 'acme', 'evaluation-2'))
    expect(await stored('evaluation-2')).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
  })
})
