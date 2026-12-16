import { Context, Data, Effect } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { DomainFailure } from '#layers/core/shared/errors'
import type { ActivityKind, ArtifactKind, RunOutcome, SessionActivity, SessionArtifact, SessionKind, SessionOutcome, SessionState, SessionTargetKind, SessionTool } from '../../shared/sessions'
import type { AgentAuth, AgentModel } from '../../shared/agent-settings'

export interface AgentRecord {
  id: string
  name: string
  createdAt: number
}

export interface AgentRepository {
  /** Atomically creates the agent's account, its workspace membership and membership of every team. */
  create(workspaceId: string, agent: AgentRecord): Promise<void>
  /** Agents that are currently members of the workspace, oldest first. */
  listInWorkspace(workspaceId: string): Promise<AgentRecord[]>
  isInWorkspace(workspaceId: string, agentId: string): Promise<boolean>
  /**
   * Removes the agent from the workspace and its teams, unassigns its issues (recorded as
   * done by `actorId`), revokes its tokens and ends its open sessions (state error). The
   * account stays, for history.
   */
  remove(workspaceId: string, agentId: string, actorId: string, at: number): Promise<void>
}

/** The same port for Effect use-cases. A database failure is a defect. */
export class Agents extends Context.Service<Agents, Effectful<AgentRepository>>()('knbun/agents/Agents') {}

/** A stored session with the names and counts the API shows (state as stored, not effective). */
export interface SessionRecord {
  id: string
  workspaceId: string
  agent: { id: string, name: string }
  createdBy: { id: string, name: string } | null
  targetKind: SessionTargetKind
  targetLabel: string
  targetIssueId: string | null
  /** The idea an evaluation session works on (M4); null otherwise. */
  targetIdeaId: string | null
  /** The target issue's identifier today, or null once it is purged. */
  issue: string | null
  teamId: string | null
  projectId: string | null
  tool: SessionTool
  kind: SessionKind
  state: SessionState
  summary: string | null
  outcome: SessionOutcome | null
  createdAt: number
  updatedAt: number
  lastCallAt: number
  expiresAt: number
  completedAt: number | null
  /** Server sessions (M3): the SDK session to resume, the model, the running run and totals. */
  sdkSessionId: string | null
  /** The SDK's running cost total for `sdkSessionId` (a resumed query reports the session's whole cost). */
  sdkCostUsd: number
  model: AgentModel | null
  runningSince: number | null
  costUsd: number
  turns: number
  runMs: number
  activityCount: number
  artifactCount: number
  lastActivity: SessionActivity | null
}

export interface NewSession {
  id: string
  workspaceId: string
  agentId: string
  /** Null for an evaluation the retry job started (M4 S4). */
  createdBy: string | null
  targetKind: SessionTargetKind
  targetLabel: string
  targetIssueId: string | null
  /** The idea an evaluation session works on (M4); null otherwise. */
  targetIdeaId?: string | null
  teamId: string | null
  projectId: string | null
  tool: SessionTool
  /** Default `external`. */
  kind?: SessionKind
  /** A server session's model (M3). */
  model?: AgentModel
  createdAt: number
  expiresAt: number
}

/** What a state change writes besides the state. */
export interface SessionPatch {
  state: SessionState
  at: number
  summary?: string
  outcome?: SessionOutcome
  /** Set for a final state. */
  completed?: boolean
}

export interface SessionRepository {
  /**
   * Inserts the session unless the workspace already has `max` open sessions as of `now`
   * (not final, and not idle or expired past the stale windows), in one guarded statement.
   */
  create(session: NewSession, max: number, now: number): Promise<boolean>
  find(id: string): Promise<SessionRecord | undefined>
  /** The workspace's sessions, newest activity first (or when opened, without one), optionally of one project. */
  listInWorkspace(workspaceId: string, filter: { projectId?: string }): Promise<SessionRecord[]>
  /** Applies `patch` only if the session is still in state `from`. Returns whether it did. */
  transition(id: string, from: SessionState, patch: SessionPatch): Promise<boolean>
  /** Records a call on an open session: `last_call_at = at`. */
  touch(id: string, at: number): Promise<void>
  /**
   * Adds the activity and moves the session from `from` to `to`, together, only if it is
   * still in `from` and has fewer than `max` activities. 'moved' means its state changed
   * meanwhile; 'full' that it is at the cap.
   */
  addActivity(id: string, from: SessionState, to: SessionState, activity: { id: string, kind: ActivityKind, body: string, createdAt: number, authorId?: string | null }, max: number): Promise<'added' | 'moved' | 'full'>
  /** Takes back an activity `addActivity` just added, for a start that failed afterwards (the session's state is left as it is). */
  removeActivity(id: string, activityId: string): Promise<void>
  /** Adds the artifact if the session is open (state not final) and under `max` artifacts. */
  addArtifact(id: string, artifact: { id: string, kind: ArtifactKind, url: string | null, issue: string | null, documentId: string | null, title: string | null, createdAt: number }, max: number): Promise<'added' | 'closed' | 'full'>
  activities(id: string): Promise<SessionActivity[]>
  artifacts(id: string): Promise<SessionArtifact[]>
  /** The session a document was first attached to, if any: the evaluation that created it (M4, backlog A1). */
  firstSessionWithDocument(documentId: string): Promise<string | undefined>

  // Server sessions' runs (M3 S5).

  /** Marks a run started (`running_since = at`) only if none is and the session is open. */
  claimRun(id: string, at: number): Promise<boolean>
  /** Clears `running_since` and adds the run to the session's totals (and keeps the SDK's running total). */
  finishRun(id: string, run: { at: number, costUsd: number, turns: number, runMs: number, sdkCostUsd?: number }): Promise<void>
  setSdkSessionId(id: string, sdkSessionId: string): Promise<void>
  /**
   * Adds a run's activity without changing the state, if the session is open and under
   * `max`; 'final' means it ended meanwhile (from outside the run).
   */
  appendRunActivity(id: string, activity: NewActivity, max: number): Promise<'added' | 'full' | 'final'>
  /** Adds the runner's own end or error activity, whatever the state and the cap. */
  forceActivity(id: string, activity: NewActivity): Promise<void>
  /** Sessions with a run marked going since before `before`, e.g. left over by a crash. */
  listRunning(before: number): Promise<SessionRecord[]>
  /** The session's last `limit` prompts and responses, oldest first. */
  conversation(id: string, limit: number): Promise<SessionActivity[]>
}

export interface NewActivity { id: string, kind: ActivityKind, body: string, createdAt: number, authorId?: string | null }

/** Sessions for Effect use-cases. A database failure is a defect. */
export class AgentSessions extends Context.Service<AgentSessions, Effectful<SessionRepository>>()('knbun/agents/AgentSessions') {}

/** A workspace's stored agent settings (M3 S3). */
export interface AgentSettingsRecord {
  workspaceId: string
  auth: AgentAuth
  apiKeyCiphertext: string | null
  apiKeyHint: string | null
  model: AgentModel
  agentId: string | null
  maxTurns: number
  maxBudgetUsd: number
  timeoutMinutes: number
  dailyBudgetUsd: number
  maxConcurrent: number
  updatedAt: number
  updatedBy: string | null
}

export interface AgentSettingsRepository {
  find(workspaceId: string): Promise<AgentSettingsRecord | undefined>
  /** Inserts or replaces the workspace's settings. */
  save(record: AgentSettingsRecord): Promise<void>
  /** Forgets the stored key and goes back to `subscription` (no row: nothing to do). */
  clearApiKey(workspaceId: string, at: number, by: string): Promise<void>
}

export class AgentSettingsStore extends Context.Service<AgentSettingsStore, Effectful<AgentSettingsRepository>>()('knbun/agents/AgentSettingsStore') {}

/** One recorded run of knbun's own agent; `sessionId` is null for a settings test. */
export interface AgentRunRecord {
  id: string
  sessionId: string | null
  workspaceId: string
  startedAt: number
  endedAt: number | null
  endReason: string | null
  costUsd: number
  turns: number
  durationMs: number
}

export interface AgentRunRepository {
  record(run: AgentRunRecord): Promise<void>
  /** The workspace's recorded cost of runs started at or after `since` (D8's daily sum). */
  costSince(workspaceId: string, since: number): Promise<number>
}

export class AgentRuns extends Context.Service<AgentRuns, Effectful<AgentRunRepository>>()('knbun/agents/AgentRuns') {}

/**
 * The process's agent configuration: `NUXT_AGENT_SECRET` (empty when unset), the
 * environment a run's child env is picked from (D6), and where chats without a checkout
 * keep their stable working directories (`<tmpdir>/knbun-sessions`).
 */
export class AgentConfig extends Context.Service<AgentConfig, {
  readonly secret: string
  readonly env: NodeJS.ProcessEnv
  readonly sessionsDir: string
  /** The database URL knbun uses (runtimeConfig `db.url`): a local one is kept from coding runs. */
  readonly databaseUrl?: string
  /** How long a minute of `timeout_minutes` is: 60 000 ms, shortened in tests. */
  readonly minuteMs: number
}>()('knbun/agents/AgentConfig') {}

/** The checked URL of knbun's own /mcp for a run (D15). */
export class McpUrlCheck extends Context.Service<McpUrlCheck, {
  readonly check: () => Promise<{ ok: true, url: string } | { ok: false, url: string, reason: string }>
}>()('knbun/agents/McpUrlCheck') {}

/**
 * What the agents layer asks of the ideas layer around an idea's evaluation session (M4 S4,
 * D2), so agents never imports ideas. The ideas layer provides it; without it every hook does
 * nothing. Each hook handles its own failures: the runner only logs one that escapes.
 */
export interface EvaluationHooksShape {
  /**
   * The one report of a run's end, for an `evaluation` session: how it ended, and the
   * session's state when it did (a question asked leaves it `awaitingInput`).
   */
  readonly onRunEnded: (session: SessionRecord, outcome: RunOutcome, sessionState: SessionState) => Effect.Effect<void>
  /** Startup reconciliation ended an interrupted run of an `evaluation` session. */
  readonly onReconciled: (session: SessionRecord) => Effect.Effect<void>
  /** A revoke of an `evaluation` session that had no running run (pending or awaiting input). */
  readonly onRevokedIdle: (session: SessionRecord, actorName: string) => Effect.Effect<void>
  /** The idea's briefing for a run, as `agentId` sees the workspace `slug`; null once the idea is gone. */
  readonly ideaBriefing: (ideaId: string, viewer: { agentId: string, slug: string }) => Effect.Effect<string | null>
}

export class EvaluationHooks extends Context.Reference<EvaluationHooksShape>('knbun/agents/EvaluationHooks', {
  defaultValue: (): EvaluationHooksShape => ({
    onRunEnded: () => Effect.void,
    onReconciled: () => Effect.void,
    onRevokedIdle: () => Effect.void,
    ideaBriefing: () => Effect.succeed(null)
  })
}) {}

/** Why a coding session's run can't have its working copy; the run then ends with this reason. */
export class CodingUnavailable extends Data.TaggedError('CodingUnavailable')<{ readonly reason: string }> {}

/** What a coding session's run gets from the coding layer (M6 S3): where it works, and how to verify. */
export interface CodingRun {
  /** The session's working copy: the run's cwd, and the only place it may change. */
  readonly cwd: string
  /** `knbun.json`'s test commands, as read at start: the system prompt names them. */
  readonly testCommands: readonly string[]
  /** The hosts its commands may reach (M6 S4). */
  readonly allowedHosts: readonly string[]
  /** What its commands may not read besides the home directory's credentials: knbun's repositories. */
  readonly denyRead: readonly string[]
  /** `knbun.json`'s setup commands, while they are still to run before this run (M6 S4); else null. */
  readonly setup: readonly string[] | null
}

/**
 * What the agents layer asks of the coding layer about a `coding` session (M6 D5, L4), so agents
 * never imports coding. Without the coding layer a coding run refuses to start.
 */
export interface CodingWorkspaceShape {
  /** The session's working copy for its next run. */
  readonly forRun: (session: SessionRecord) => Effect.Effect<CodingRun, CodingUnavailable>
  /** The setup commands ran successfully: later runs have none. */
  readonly setupDone: (session: SessionRecord) => Effect.Effect<void>
  /** A line on the working copy's changes against its base, after a run; null when it can't be read. */
  readonly changes: (session: SessionRecord) => Effect.Effect<string | null>
  /** The session ended (a revoke, or knbun closing it): its working copy and branch go. Never fails. */
  readonly onEnded: (session: SessionRecord) => Effect.Effect<void>
}

export class CodingWorkspace extends Context.Reference<CodingWorkspaceShape>('knbun/agents/CodingWorkspace', {
  defaultValue: (): CodingWorkspaceShape => ({
    forRun: () => Effect.fail(new CodingUnavailable({ reason: 'Coding sessions are not available in this server' })),
    changes: () => Effect.succeed(null),
    setupDone: () => Effect.void,
    onEnded: () => Effect.void
  })
}) {}

/** An idea `search_ideas` found. */
export interface IdeaSearchHit {
  id: string
  title: string
  state: string
  answer: string | null
}

/** What `capture_idea` reports back about the stored idea. */
export interface CapturedIdea {
  id: string
  title: string
  state: string
  references: readonly { url: string, kind: string }[]
}

/**
 * The idea MCP tools' use-cases (M4 S2, D2). Defined here and provided by the ideas layer,
 * so the agents layer never imports ideas. Each acts as `userId`, a member of `slug`.
 */
export class IdeaTools extends Context.Service<IdeaTools, {
  /** Stores a note with its references, as a capture from knbun's app does. */
  readonly capture: (userId: string, slug: string, input: { note: string, references?: readonly { url: string, title?: string }[] }) => Effect.Effect<CapturedIdea, DomainFailure>
  /** Titles, states and answers of the workspace's ideas matching `query`, at most 20. Read-only. */
  readonly search: (userId: string, slug: string, query: string) => Effect.Effect<IdeaSearchHit[], DomainFailure>
  /**
   * Validates and stores an evaluation's proposals (M4 S5) from the evaluation session
   * `sessionId` of idea `ideaId`, and moves the idea to `proposed`. `input` is the tool's
   * raw arguments: the ideas layer owns their schema.
   */
  readonly submitProposals: (userId: string, slug: string, session: { sessionId: string, ideaId: string }, input: unknown) => Effect.Effect<{ submitted: number, state: string }, DomainFailure>
  /**
   * Replaces a pending current-round proposal of the idea with a revised one (M4 S9), keeping
   * the previous version, and adds the agent's note to its thread. `input` is the tool's raw
   * arguments `{ proposalId, note, proposal }`.
   */
  readonly reviseProposal: (userId: string, slug: string, session: { sessionId: string, ideaId: string }, input: unknown) => Effect.Effect<{ revised: string }, DomainFailure>
  /** Answers a reply without changing the proposal: adds the agent's note to its thread (M4 S9). `input` is `{ proposalId, note }`. */
  readonly settleProposal: (userId: string, slug: string, session: { sessionId: string, ideaId: string }, input: unknown) => Effect.Effect<{ settled: string, result: string }, DomainFailure>
}>()('knbun/agents/IdeaTools') {}

/**
 * The readiness MCP tool's use-case (M5 S5). Defined here and provided by the readiness layer,
 * so the agents layer never imports it. Acts as `userId`, a member of `slug`.
 */
export class ReadinessTools extends Context.Service<ReadinessTools, {
  /**
   * Stores a research session's proposed description for its target issue `issueId`.
   * `input` is the tool's raw arguments: the readiness layer owns their schema.
   */
  readonly proposeDescription: (userId: string, slug: string, session: { sessionId: string, issueId: string }, input: unknown) => Effect.Effect<{ proposed: string }, DomainFailure>
}>()('knbun/agents/ReadinessTools') {}

/** The session caps, lowered in tests. */
export class SessionLimits extends Context.Service<SessionLimits, {
  readonly openPerWorkspace: number
  readonly activitiesPerSession: number
  readonly artifactsPerSession: number
}>()('knbun/agents/SessionLimits') {}
