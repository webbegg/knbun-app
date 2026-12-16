import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { projects, workspaces } from '../../../workspace/server/db/schema'
import { documents } from '../../../docs/server/db/schema'
import { agentSessions } from '../../../agents/server/db/schema'
import { IDEA_STATES, MESSAGE_AUTHOR_KINDS, PROPOSAL_KINDS, PROPOSAL_STATES, REFERENCE_KINDS } from '../../shared/ideas'

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)

/** A captured idea: a short note plus references (M4 S1). */
export const ideas = sqliteTable('ideas', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  /** The capturing device's key: a resend of the same capture returns the stored idea (D15). */
  clientKey: text('client_key').notNull(),
  title: text('title').notNull(),
  note: text('note').notNull(),
  state: text('state', { enum: IDEA_STATES }).notNull().default('new'),
  /** Why evaluation is waiting or stopped, in plain words. */
  evaluationNote: text('evaluation_note'),
  /** When the retry job should start this `new` idea; null means no automatic retry (D10). */
  retryAt: integer('retry_at', { mode: 'number' }),
  /** The research's one-sentence answer. */
  answer: text('answer'),
  researchDocId: text('research_doc_id').references(() => documents.id, { onDelete: 'set null' }),
  archivedReason: text('archived_reason'),
  /** Counts evaluation starts; proposals carry the round they were submitted in (D22). */
  round: integer('round').notNull().default(0),
  /** A project S11's Reopen keeps among the candidates until a session starts. */
  forcedProjectId: text('forced_project_id').references(() => projects.id, { onDelete: 'set null' }),
  /**
   * The candidate project ids (JSON array) the open evaluation started with, so every run of it,
   * after a restart too, gets the same briefing; null when no evaluation is open (backlog A2).
   */
  candidateProjectIds: text('candidate_project_ids'),
  /** The proposal a reply run is about, while one runs (S9); decisions are refused meanwhile. */
  replyingProposalId: text('replying_proposal_id').references((): AnySQLiteColumn => ideaProposals.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, t => [
  uniqueIndex('ideas_client_key_idx').on(t.workspaceId, t.clientKey),
  index('ideas_workspace_state_idx').on(t.workspaceId, t.state),
  index('ideas_retry_idx').on(t.state, t.retryAt)
])

/**
 * One row per capture, kept when its idea is deleted: the hourly capture limit counts these,
 * so deleting ideas never makes room (D6).
 */
export const ideaCaptures = sqliteTable('idea_captures', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'number' }).notNull()
}, t => [
  index('idea_captures_workspace_idx').on(t.workspaceId, t.createdAt)
])

/** A URL attached to an idea. */
export const ideaReferences = sqliteTable('idea_references', {
  id: text('id').primaryKey(),
  ideaId: text('idea_id').notNull().references(() => ideas.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  kind: text('kind', { enum: REFERENCE_KINDS }).notNull(),
  title: text('title'),
  timestampSeconds: integer('timestamp_seconds'),
  position: integer('position').notNull()
}, t => [
  index('idea_references_idea_idx').on(t.ideaId, t.position)
])

/** One suggested outcome of evaluating an idea, decided by a person (M4 S5, S6). */
export const ideaProposals = sqliteTable('idea_proposals', {
  id: text('id').primaryKey(),
  ideaId: text('idea_id').notNull().references(() => ideas.id, { onDelete: 'cascade' }),
  round: integer('round').notNull(),
  sessionId: text('session_id').references(() => agentSessions.id, { onDelete: 'set null' }),
  kind: text('kind', { enum: PROPOSAL_KINDS }).notNull(),
  state: text('state', { enum: PROPOSAL_STATES }).notNull().default('pending'),
  why: text('why').notNull(),
  /** JSON: string[]. */
  changes: text('changes').notNull(),
  /** JSON: the four risk axes, each `{ level, reason }`. */
  axes: text('axes').notNull(),
  /** JSON: the kind's payload (S5). */
  payload: text('payload').notNull(),
  /** JSON: what accepting created, per payload item (S6). */
  applied: text('applied'),
  applyError: text('apply_error'),
  rejectReason: text('reject_reason'),
  decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: integer('decided_at', { mode: 'number' }),
  createdAt: timestamp('created_at'),
  revisedAt: integer('revised_at', { mode: 'number' }),
  /** JSON: `{ why, changes, axes, payload }` as they were before the latest revise (S9, D19). */
  previous: text('previous'),
  /** Put aside: out of the deck, in the Aside tray (S9). */
  aside: integer('aside', { mode: 'boolean' }).notNull().default(false),
  /** JSON: a reply or edits the person had begun when they put it aside. */
  asideDraft: text('aside_draft')
}, t => [
  index('idea_proposals_idea_idx').on(t.ideaId, t.round, t.state)
])

/**
 * An archived idea resurfaced for a project (M4 S11): one row per pair, kept once dismissed
 * so the same idea is never suggested for the project again.
 */
export const ideaSuggestions = sqliteTable('idea_suggestions', {
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  ideaId: text('idea_id').notNull().references(() => ideas.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at'),
  /** Epoch ms; set by Dismiss, and by Reopen (the suggestion has been acted on). */
  dismissedAt: integer('dismissed_at', { mode: 'number' })
}, t => [
  primaryKey({ columns: [t.projectId, t.ideaId] }),
  index('idea_suggestions_idea_idx').on(t.ideaId)
])

/**
 * When each project was last resurfaced for (M4 S11, D21): at most once per project per hour.
 * Stored, so a restart does not spend another model call (backlog A7).
 */
export const ideaResurfacings = sqliteTable('idea_resurfacings', {
  projectId: text('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  /** Epoch ms the decision model was last asked for the project. */
  at: integer('at', { mode: 'number' }).notNull()
})

/** The thread under a proposal: a person's replies and the agent's answers (S9). */
export const ideaProposalMessages = sqliteTable('idea_proposal_messages', {
  id: text('id').primaryKey(),
  proposalId: text('proposal_id').notNull().references(() => ideaProposals.id, { onDelete: 'cascade' }),
  authorKind: text('author_kind', { enum: MESSAGE_AUTHOR_KINDS }).notNull(),
  /** The person, or the agent member; null once their account is gone. */
  authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  createdAt: integer('created_at', { mode: 'number' }).notNull()
}, t => [
  index('idea_proposal_messages_proposal_idx').on(t.proposalId, t.createdAt)
])
