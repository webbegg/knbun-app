import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { issues } from '../../../issues/server/db/schema'
import { projects, teams, workspaces } from '../../../workspace/server/db/schema'
import { ACTIVITY_KINDS, ARTIFACT_KINDS, SESSION_KINDS, SESSION_OUTCOMES, SESSION_STATES, SESSION_TARGET_KINDS, SESSION_TOOLS } from '../../shared/sessions'
import { AGENT_AUTH, AGENT_CAPS, AGENT_MODELS } from '../../shared/agent-settings'

/**
 * One external agent run started from knbun (M2 S2, D4). Its target survives deletion as
 * `target_label`; `team_id` keeps an issue session's visibility after the issue is purged,
 * and `project_id` is the project when it was opened (a snapshot, never updated).
 */
export const agentSessions = sqliteTable('agent_sessions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  /** The agent member it acts as (D6). Agent accounts are never deleted, only removed. */
  agentId: text('agent_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  targetKind: text('target_kind', { enum: SESSION_TARGET_KINDS }).notNull(),
  targetLabel: text('target_label').notNull(),
  /** Set null when the trash purge hard-deletes the issue. */
  targetIssueId: text('target_issue_id').references(() => issues.id, { onDelete: 'set null' }),
  /**
   * The idea an evaluation session works on (M4 S1). No foreign key on purpose: the ideas
   * layer sits on agents, so this schema must not import it; deleting an idea nulls it.
   */
  targetIdeaId: text('target_idea_id'),
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  tool: text('tool', { enum: SESSION_TOOLS }).notNull(),
  state: text('state', { enum: SESSION_STATES }).notNull().default('pending'),
  summary: text('summary'),
  outcome: text('outcome', { enum: SESSION_OUTCOMES }),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  /** The stale clock: the last authenticated call, starting at `created_at`. */
  lastCallAt: integer('last_call_at', { mode: 'number' }).notNull(),
  /** When its token stops working; past it, the session reads stale. */
  expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
  completedAt: integer('completed_at', { mode: 'number' }),
  /** M3: `external` (M2), or a server session's `chat` or `research`. */
  kind: text('kind', { enum: SESSION_KINDS }).notNull().default('external'),
  /** The Claude Agent SDK's session, which a chat's next run resumes (D9). */
  sdkSessionId: text('sdk_session_id'),
  /**
   * The SDK's own running cost total for that session: a resumed query reports the whole
   * session's cost, so a run's cost is its total less this.
   */
  sdkCostUsd: real('sdk_cost_usd').notNull().default(0),
  model: text('model', { enum: AGENT_MODELS }),
  /** Set while a run is going (claimed atomically); startup reconciliation ends leftovers. */
  runningSince: integer('running_since', { mode: 'number' }),
  /** Sums of the session's `agent_runs`, kept in step. */
  costUsd: real('cost_usd').notNull().default(0),
  turns: integer('turns').notNull().default(0),
  runMs: integer('run_ms').notNull().default(0)
}, t => [
  index('agent_sessions_workspace_idx').on(t.workspaceId, t.state),
  index('agent_sessions_agent_idx').on(t.agentId),
  index('agent_sessions_project_idx').on(t.projectId),
  index('agent_sessions_idea_idx').on(t.targetIdeaId)
])

export const agentSessionActivities = sqliteTable('agent_session_activities', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ACTIVITY_KINDS }).notNull(),
  body: text('body').notNull(),
  /** The person who wrote a `prompt`, or started the run (M3); null for the agent's own. */
  authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: integer('created_at', { mode: 'number' }).notNull()
}, t => [
  index('agent_session_activities_session_idx').on(t.sessionId, t.createdAt)
])

/**
 * How a workspace runs knbun's own agent (M3 S3). The API key is stored only encrypted
 * (`agent/secret-box.ts`); `api_key_hint` is its last 4 characters.
 */
export const agentSettings = sqliteTable('agent_settings', {
  workspaceId: text('workspace_id').primaryKey().references(() => workspaces.id, { onDelete: 'cascade' }),
  auth: text('auth', { enum: AGENT_AUTH }).notNull().default('subscription'),
  apiKeyCiphertext: text('api_key_ciphertext'),
  apiKeyHint: text('api_key_hint'),
  model: text('model', { enum: AGENT_MODELS }).notNull().default('sonnet'),
  /** The agent member server sessions act as (D7). */
  agentId: text('agent_id').references(() => users.id, { onDelete: 'set null' }),
  maxTurns: integer('max_turns').notNull().default(AGENT_CAPS.maxTurns.default),
  maxBudgetUsd: real('max_budget_usd').notNull().default(AGENT_CAPS.maxBudgetUsd.default),
  timeoutMinutes: integer('timeout_minutes').notNull().default(AGENT_CAPS.timeoutMinutes.default),
  dailyBudgetUsd: real('daily_budget_usd').notNull().default(AGENT_CAPS.dailyBudgetUsd.default),
  maxConcurrent: integer('max_concurrent').notNull().default(AGENT_CAPS.maxConcurrent.default),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' })
})

/**
 * One run of knbun's own agent (M3 S4): a session's run, or a settings test (no session).
 * The daily budget sums `cost_usd` by the UTC day of `started_at`.
 */
export const agentRuns = sqliteTable('agent_runs', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').references(() => agentSessions.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  startedAt: integer('started_at', { mode: 'number' }).notNull(),
  endedAt: integer('ended_at', { mode: 'number' }),
  endReason: text('end_reason'),
  costUsd: real('cost_usd').notNull().default(0),
  turns: integer('turns').notNull().default(0),
  durationMs: integer('duration_ms').notNull().default(0)
}, t => [
  index('agent_runs_workspace_idx').on(t.workspaceId, t.startedAt),
  index('agent_runs_session_idx').on(t.sessionId)
])

export const agentSessionArtifacts = sqliteTable('agent_session_artifacts', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ARTIFACT_KINDS }).notNull(),
  url: text('url'),
  /** An issue identifier, for kind `issue` (identifiers are never reused). */
  issue: text('issue'),
  documentId: text('document_id'),
  title: text('title'),
  createdAt: integer('created_at', { mode: 'number' }).notNull()
}, t => [
  index('agent_session_artifacts_session_idx').on(t.sessionId)
])
