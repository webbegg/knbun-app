import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Cause, Clock, Effect } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound, Unauthorized } from '#layers/core/shared/errors'
import { issueSessionToken, revokeSessionTokens } from '#layers/auth/server/usecases/tokens'
import { getIssue } from '#layers/issues/server/usecases/issues'
import { getProject } from '#layers/projects/server/usecases/projects'
import { getDoc } from '#layers/docs/server/usecases/docs'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import {
  ACTIVITY_BODY_MAX, ARTIFACT_TITLE_MAX, ARTIFACT_URL_MAX, effectiveSessionState, isFinalSessionState, LAST_CALL_WRITE_EVERY_MS,
  nextSessionState, SESSION_TOKEN_TTL_MS, SUMMARY_MAX
} from '../../shared/sessions'
import type { ActivityKind, ArtifactKind, CreateSessionInput, Session, SessionDetail, SessionOutcome, SessionState, SessionTargetKind } from '../../shared/sessions'
import { AgentConfig, Agents, AgentSessions, CodingWorkspace, EvaluationHooks, SessionLimits } from '../domain/ports'
import { RunRegistry } from '../agent/run-registry'
import type { SessionRecord } from '../domain/ports'

// Agent sessions (M2 S2–S5). People open, list and revoke them over HTTP; the agent drives
// one with its session token over MCP. Every read computes the effective state, and writes
// "stale" (revoking the token) when the clock says so (D5).

const ENDED = 'This session has ended'

export const toSession = ({ workspaceId: _w, targetIssueId: _t, teamId: _team, updatedAt: _u, sdkSessionId: _sdk, sdkCostUsd: _sdkCost, model: _m, runningSince, runMs: _r, ...record }: SessionRecord, now: number): Session => ({
  ...record,
  running: runningSince !== null,
  state: effectiveSessionState(record, now)
})

/** Tells every open tab of the workspace that the session changed (S6). */
export const announce = Effect.fn(function* (record: Pick<SessionRecord, 'id' | 'workspaceId' | 'projectId'>) {
  yield* (yield* LiveUpdates).sessionsChanged(record.workspaceId, { sessionId: record.id, projectId: record.projectId })
})

/** Writes `stale` for a session the clock has made stale, and revokes its token. */
const settleStale = Effect.fn('sessions.settleStale')(function* (record: SessionRecord, now: number) {
  if (isFinalSessionState(record.state) || effectiveSessionState(record, now) !== 'stale') {
    return
  }
  if (yield* (yield* AgentSessions).transition(record.id, record.state, { state: 'stale', at: now, completed: true })) {
    yield* revokeSessionTokens(record.id)
    yield* announce(record)
  }
})

/**
 * `settleStale` for a read: the answer already shows the effective state, so a failed write
 * is logged and left for the next read rather than failing the read.
 */
const settleQuietly = (record: SessionRecord, now: number) => settleStale(record, now).pipe(
  Effect.catchCause(cause => Cause.hasInterruptsOnly(cause)
    ? Effect.failCause(cause)
    : Effect.logWarning(`[sessions] could not write session ${record.id} stale`, cause))
)

const requireMembership = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

/** The workspace, if the actor may open and revoke sessions (D13). */
export const requireManager = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* requireMembership(actorId, slug)
  if (membership.role === 'member') {
    return yield* new Forbidden({ message: 'Only workspace owners and admins can open and revoke agent sessions' })
  }
  return membership.workspace
})

/**
 * Whether the actor sees the session: a project or an idea session (like ideas themselves,
 * M4 S1) everyone; an issue session its team's members.
 */
const visibility = Effect.fn(function* (actorId: string, workspaceId: string) {
  const teamIds = new Set((yield* (yield* Workspaces).listTeamsWithStates(workspaceId, actorId)).map(t => t.id))
  return (record: SessionRecord) => record.targetKind === 'project' || record.targetKind === 'idea' || (record.teamId !== null && teamIds.has(record.teamId))
})

export interface SessionTarget { kind: SessionTargetKind, label: string, issueId: string | null, ideaId?: string | null, teamId: string | null, projectId: string | null }

/** The session's target, which the actor and the acting agent must both see (not in the trash). */
export const resolveTarget = Effect.fn(function* (actorId: string, slug: string, agent: { id: string, name: string }, input: CreateSessionInput['target']) {
  if ('issue' in input) {
    const issue = yield* getIssue(actorId, slug, input.issue.trim().toUpperCase())
    if (issue.deletedAt !== null) {
      return yield* new NotFound({ message: `${issue.identifier} is in the trash` })
    }
    // The session acts as the agent, which joins only the teams that existed when it was made.
    yield* getIssue(agent.id, slug, issue.identifier).pipe(Effect.catchTag('NotFound', () =>
      Effect.fail(new Conflict({ message: `${agent.name} is not in team ${issue.identifier.split('-')[0]}; add it to the team first` }))))
    return { kind: 'issue', label: issue.identifier, issueId: issue.id, teamId: issue.teamId, projectId: issue.projectId } satisfies SessionTarget
  }
  const project = yield* getProject(actorId, slug, input.project)
  return { kind: 'project', label: project.name, issueId: null, teamId: null, projectId: project.id } satisfies SessionTarget
})

/** Opens a session acting as `agentId`, with its token. The secret is in the result and nowhere else. */
export const createSession = Effect.fn('sessions.create')(function* (actorId: string, slug: string, input: CreateSessionInput) {
  const workspace = yield* requireManager(actorId, slug)
  const agent = (yield* (yield* Agents).listInWorkspace(workspace.id)).find(a => a.id === input.agentId)
  if (!agent) {
    return yield* new NotFound({ message: 'Agent not found' })
  }
  const target = yield* resolveTarget(actorId, slug, agent, input.target)

  const now = yield* Clock.currentTimeMillis
  const id = crypto.randomUUID()
  const expiresAt = now + SESSION_TOKEN_TTL_MS
  const sessions = yield* AgentSessions
  const { openPerWorkspace } = yield* SessionLimits
  // The token first: one whose session row never lands is refused anyway (D14), while a
  // session without a token would hold a cap slot until it went stale.
  const token = yield* issueSessionToken(agent.id, id, expiresAt)
  const created = yield* sessions.create({
    id,
    workspaceId: workspace.id,
    agentId: agent.id,
    createdBy: actorId,
    targetKind: target.kind,
    targetLabel: target.label,
    targetIssueId: target.issueId,
    teamId: target.teamId,
    projectId: target.projectId,
    tool: input.tool,
    createdAt: now,
    expiresAt
  }, openPerWorkspace, now)
  if (!created) {
    yield* revokeSessionTokens(id)
    return yield* new Conflict({ message: `This workspace has ${openPerWorkspace} open agent sessions; complete or revoke some first` })
  }
  const record = (yield* sessions.find(id))!
  yield* announce(record)
  return { session: toSession(record, now), token }
})

/** The sessions the actor can see, latest activity first, by effective state when `state` is given. */
export const listSessions = Effect.fn('sessions.list')(function* (actorId: string, slug: string, filter: { projectId?: string, state?: SessionState }) {
  const { workspace } = yield* requireMembership(actorId, slug)
  const canSee = yield* visibility(actorId, workspace.id)
  const now = yield* Clock.currentTimeMillis
  const records = (yield* (yield* AgentSessions).listInWorkspace(workspace.id, { projectId: filter.projectId })).filter(canSee)
  yield* Effect.forEach(records, record => settleQuietly(record, now), { discard: true })
  return records.map(record => toSession(record, now)).filter(session => !filter.state || session.state === filter.state)
})

/** A session the actor can see, in the workspace. */
export const requireVisible = Effect.fn(function* (actorId: string, slug: string, id: string) {
  const { workspace } = yield* requireMembership(actorId, slug)
  const record = yield* (yield* AgentSessions).find(id)
  if (!record || record.workspaceId !== workspace.id || !(yield* visibility(actorId, workspace.id))(record)) {
    return yield* new NotFound({ message: 'Session not found' })
  }
  return { record, workspace }
})

export const getSession = Effect.fn('sessions.get')(function* (actorId: string, slug: string, id: string) {
  const { record } = yield* requireVisible(actorId, slug, id)
  const now = yield* Clock.currentTimeMillis
  yield* settleQuietly(record, now)
  const sessions = yield* AgentSessions
  const [activities, artifacts] = yield* Effect.all([sessions.activities(id), sessions.artifacts(id)], { concurrency: 'unbounded' })
  return { ...toSession(record, now), activities, artifacts } satisfies SessionDetail
})

/** The actor's name in the workspace, for "Revoked by …" and the like. */
export const memberName = Effect.fn(function* (workspaceId: string, actorId: string) {
  return (yield* (yield* Workspaces).listMembers(workspaceId)).find(m => m.id === actorId)?.name ?? 'an admin'
})

/**
 * Ends a session as `error` with who did it, and revokes its token (owners and admins, D13).
 * A server session's run is aborted after the state is written, and records why.
 */
export const revokeSession = Effect.fn('sessions.revoke')(function* (actorId: string, slug: string, id: string) {
  yield* requireManager(actorId, slug)
  const { record, workspace } = yield* requireVisible(actorId, slug, id)
  yield* revokeRecord(record, yield* memberName(workspace.id, actorId))
})

/**
 * Revokes `record` as `actorName` (M4 S4): the state first, then a running run is aborted with
 * `{ by: 'revoke', actorName }`, which reports its own end. An `evaluation` session with no
 * run going is reported to the ideas layer here (`onRevokedIdle`). Also used when an idea is deleted.
 */
export const revokeRecord = Effect.fn('sessions.revokeRecord')(function* (record: SessionRecord, actorName: string) {
  const now = yield* Clock.currentTimeMillis
  yield* applyEvent(record.id, { type: 'revoke', reason: `Revoked by ${actorName}` }, now)
  if (record.tool === 'knbun') {
    const stopped = yield* (yield* RunRegistry).abort(record.id, { by: 'revoke', actorName })
    yield* removeSessionDir(record.id)
    if (record.kind === 'coding') {
      // Its working copy and branch go with it (M6 S2).
      yield* (yield* CodingWorkspace).onEnded(record)
    }
    if (record.kind === 'evaluation' && !stopped) {
      const latest = (yield* (yield* AgentSessions).find(record.id)) ?? record
      yield* (yield* EvaluationHooks).onRevokedIdle(latest, actorName)
    }
  }
})

/**
 * Ends an open session as `error` or `complete` on the system's behalf (the evaluation
 * lifecycle, M4 S4): its tokens and directory go with it. A session already final is left
 * as it is; false then.
 */
export const closeSession = Effect.fn('sessions.close')(function* (sessionId: string, end: { state: 'error' | 'complete', summary: string, outcome: SessionOutcome }) {
  const sessions = yield* AgentSessions
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = yield* sessions.find(sessionId)
    if (!record || isFinalSessionState(record.state)) {
      return false
    }
    const at = yield* Clock.currentTimeMillis
    if (yield* sessions.transition(sessionId, record.state, { state: end.state, at, summary: end.summary, outcome: end.outcome, completed: true })) {
      yield* revokeSessionTokens(sessionId)
      yield* removeSessionDir(sessionId)
      if (record.kind === 'coding') {
        yield* (yield* CodingWorkspace).onEnded(record)
      }
      yield* announce(record)
      return true
    }
  }
  return false
})

/**
 * A coding run's `TMPDIR` (M6 L7). The sandbox makes its network bridges' sockets there, and a
 * socket's path has at most ~104 bytes, so it is short and fixed rather than in a session
 * directory whose length depends on where knbun keeps them. They share one parent, which a
 * coding run may not read (only its own directory in it), and which only knbun's user can enter.
 */
export const CODING_TMP_ROOT = '/tmp/knbun-coding'
export const codingTmpDir = (sessionId: string) => join(CODING_TMP_ROOT, sessionId)

/** Removes a chat's stable working directory (and a coding run's temp directory) once the session has ended (S5). */
export const removeSessionDir = Effect.fn(function* (sessionId: string) {
  const { sessionsDir } = yield* AgentConfig
  yield* Effect.promise(() => Promise.all([
    rm(join(sessionsDir, sessionId), { recursive: true, force: true }),
    rm(codingTmpDir(sessionId), { recursive: true, force: true })
  ]).catch(() => {}))
})

/** The current record, or `ended` when it is final or the clock made it stale (written so). */
const openRecord = Effect.fn(function* (sessionId: string, now: number) {
  const record = yield* (yield* AgentSessions).find(sessionId)
  if (!record) {
    return undefined
  }
  if (effectiveSessionState(record, now) !== record.state || isFinalSessionState(record.state)) {
    yield* settleStale(record, now)
    return 'ended' as const
  }
  return record
})

/** Applies a `complete` or `revoke` event, retrying if the state moved meanwhile. */
export const applyEvent = Effect.fn(function* (sessionId: string, event: { type: 'complete', outcome: SessionOutcome, summary: string } | { type: 'revoke', reason: string }, now: number) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = yield* openRecord(sessionId, now)
    if (record === undefined) {
      return yield* new NotFound({ message: 'Session not found' })
    }
    if (record === 'ended') {
      return yield* new Conflict({ message: ENDED })
    }
    const state = nextSessionState(record.state, event.type === 'complete' ? { type: 'complete', outcome: event.outcome } : event)!
    const patch = event.type === 'complete'
      ? { state, at: now, summary: event.summary, outcome: event.outcome, completed: true }
      : { state, at: now, summary: event.reason, completed: true }
    if (yield* (yield* AgentSessions).transition(sessionId, record.state, patch)) {
      yield* revokeSessionTokens(sessionId)
      yield* announce(record)
      return
    }
  }
  return yield* new Conflict({ message: 'This session changed meanwhile; try again' })
})

// What the agent does with its session token (S3, S4). The MCP handler has authenticated the
// token and knows the session is the token's own.

/** The token's own session, as the agent sees it. */
export const ownSession = Effect.fn('sessions.own')(function* (sessionId: string) {
  const record = yield* (yield* AgentSessions).find(sessionId)
  if (!record) {
    return yield* new NotFound({ message: 'Session not found' })
  }
  return toSession(record, yield* Clock.currentTimeMillis)
})

/**
 * Records an authenticated call on the session: a pending one starts at once; otherwise
 * `last_call_at` is written at most once a minute. A session that is final, or that the
 * clock made stale (written so, token revoked), is a 401.
 */
export const authorizeSessionCall = Effect.fn('sessions.authorize')(function* (sessionId: string) {
  const now = yield* Clock.currentTimeMillis
  const record = yield* openRecord(sessionId, now)
  if (record === undefined || record === 'ended') {
    return yield* new Unauthorized({ message: ENDED })
  }
  const sessions = yield* AgentSessions
  if (record.state === 'pending') {
    if (yield* sessions.transition(sessionId, 'pending', { state: nextSessionState('pending', { type: 'tokenUsed' })!, at: now })) {
      yield* announce(record)
    }
  } else if (now - record.lastCallAt >= LAST_CALL_WRITE_EVERY_MS) {
    yield* sessions.touch(sessionId, now)
  }
  return toSession((yield* sessions.find(sessionId))!, now)
})

export const postSessionActivity = Effect.fn('sessions.activity')(function* (sessionId: string, input: { kind: ActivityKind, body: string }) {
  const body = input.body.trim()
  if (!body || body.length > ACTIVITY_BODY_MAX) {
    return yield* new Invalid({ message: `An activity is 1 to ${ACTIVITY_BODY_MAX} characters` })
  }
  const now = yield* Clock.currentTimeMillis
  const sessions = yield* AgentSessions
  const { activitiesPerSession } = yield* SessionLimits
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = yield* openRecord(sessionId, now)
    if (record === undefined) {
      return yield* new NotFound({ message: 'Session not found' })
    }
    if (record === 'ended') {
      return yield* new Conflict({ message: ENDED })
    }
    // In a server session only an elicitation moves the state; knbun's runs move the rest (M3 S5).
    const to = record.tool === 'knbun' && input.kind !== 'elicitation'
      ? record.state
      : nextSessionState(record.state, { type: 'activity', kind: input.kind })!
    const result = yield* sessions.addActivity(sessionId, record.state, to, { id: crypto.randomUUID(), kind: input.kind, body, createdAt: now }, activitiesPerSession)
    if (result === 'added') {
      yield* announce(record)
      return { state: to }
    }
    if (result === 'full') {
      return yield* new Conflict({ message: `This session has ${activitiesPerSession} activities, its most; complete it` })
    }
  }
  return yield* new Conflict({ message: 'This session changed meanwhile; try again' })
})

const httpsUrl = (url: string | undefined) => {
  try {
    return url !== undefined && url.length <= ARTIFACT_URL_MAX && new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

/** Attaches an artifact; an issue or document must be one `agentId` can see in the workspace. */
export const attachSessionArtifact = Effect.fn('sessions.artifact')(function* (
  sessionId: string,
  agentId: string,
  slug: string,
  input: { kind: ArtifactKind, url?: string, issue?: string, document?: string, title?: string }
) {
  const title = input.title?.trim() || null
  if (title !== null && title.length > ARTIFACT_TITLE_MAX) {
    return yield* new Invalid({ message: `A title is at most ${ARTIFACT_TITLE_MAX} characters` })
  }
  const artifact = { url: null as string | null, issue: null as string | null, documentId: null as string | null }
  switch (input.kind) {
    case 'pr':
    case 'link':
      if (!httpsUrl(input.url)) {
        return yield* new Invalid({ message: `A ${input.kind === 'pr' ? 'PR' : 'link'} needs an https URL` })
      }
      artifact.url = input.url!
      break
    case 'issue':
      if (!input.issue) {
        return yield* new Invalid({ message: 'Name the issue, e.g. "AR-12"' })
      }
      artifact.issue = (yield* getIssue(agentId, slug, input.issue.trim().toUpperCase())).identifier
      break
    case 'document':
      if (!input.document) {
        return yield* new Invalid({ message: 'Give the document id' })
      }
      artifact.documentId = (yield* getDoc(agentId, slug, input.document)).id
      break
  }
  const now = yield* Clock.currentTimeMillis
  const record = yield* openRecord(sessionId, now)
  if (record === undefined) {
    return yield* new NotFound({ message: 'Session not found' })
  }
  if (record === 'ended') {
    return yield* new Conflict({ message: ENDED })
  }
  const { artifactsPerSession } = yield* SessionLimits
  const result = yield* (yield* AgentSessions).addArtifact(sessionId, { id: crypto.randomUUID(), kind: input.kind, ...artifact, title, createdAt: now }, artifactsPerSession)
  if (result === 'closed') {
    return yield* new Conflict({ message: ENDED })
  }
  if (result === 'full') {
    return yield* new Conflict({ message: `This session has ${artifactsPerSession} artifacts, its most` })
  }
  yield* announce(record)
  return { attached: input.kind, ...artifact, title }
})

/** Completes the session with its summary (outcome success unless failed) and revokes its token. */
export const completeSession = Effect.fn('sessions.complete')(function* (sessionId: string, input: { summary: string, outcome?: SessionOutcome }) {
  const summary = input.summary.trim()
  if (!summary || summary.length > SUMMARY_MAX) {
    return yield* new Invalid({ message: `A summary is 1 to ${SUMMARY_MAX} characters` })
  }
  yield* applyEvent(sessionId, { type: 'complete', outcome: input.outcome ?? 'success', summary }, yield* Clock.currentTimeMillis)
})
