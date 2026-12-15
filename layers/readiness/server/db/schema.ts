import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { issues } from '../../../issues/server/db/schema'
import { documents } from '../../../docs/server/db/schema'
import { agentRuns, agentSessions } from '../../../agents/server/db/schema'
import { READINESS_VERDICTS } from '../../shared/readiness'
import { DESCRIPTION_PROPOSAL_STATES, READINESS_STATES, SUGGESTION_FIELDS, SUGGESTION_STATES } from '../../shared/domain'

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)

/**
 * An issue's readiness (M5 S2): one row per issue, beside it, never in it (D4). `scores` holds
 * the nine `{ score, reason }` of the last score; an abstain keeps them and says why.
 */
export const issueReadiness = sqliteTable('issue_readiness', {
  issueId: text('issue_id').primaryKey().references(() => issues.id, { onDelete: 'cascade' }),
  /** `scored`, `abstained` (the model gave no usable answer; earlier scores kept), or `pending` (a check is waiting). */
  state: text('state', { enum: READINESS_STATES }).notNull(),
  /** JSON: the nine fields' `{ score, reason }`; null until a first score. */
  scores: text('scores'),
  total: integer('total'),
  verdict: text('verdict', { enum: READINESS_VERDICTS }),
  abstainReason: text('abstain_reason'),
  /** A hash of the title and description that were scored: a different one is out of date. */
  scoredTextHash: text('scored_text_hash'),
  scoredAt: integer('scored_at', { mode: 'number' }),
  /** When a check was asked for and is still waiting (the hourly job scores it). */
  requestedAt: integer('requested_at', { mode: 'number' }),
  runId: text('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at')
}, t => [
  index('issue_readiness_requested_idx').on(t.requestedAt)
])

/** One proposed value for one field of a new issue, with its reason (M5 S6). */
export const issueTriageSuggestions = sqliteTable('issue_triage_suggestions', {
  id: text('id').primaryKey(),
  issueId: text('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
  field: text('field', { enum: SUGGESTION_FIELDS }).notNull(),
  /** JSON: a project id, label ids, a priority 0–4, or a duplicate's issue id. */
  value: text('value').notNull(),
  reason: text('reason').notNull(),
  state: text('state', { enum: SUGGESTION_STATES }).notNull().default('pending'),
  decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: integer('decided_at', { mode: 'number' }),
  createdAt: timestamp('created_at')
}, t => [
  index('issue_triage_suggestions_issue_idx').on(t.issueId, t.state)
])

/** A research session's proposed description for an issue, applied only on accept (M5 S5). */
export const issueDescriptionProposals = sqliteTable('issue_description_proposals', {
  id: text('id').primaryKey(),
  issueId: text('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
  sessionId: text('session_id').references(() => agentSessions.id, { onDelete: 'set null' }),
  researchDocId: text('research_doc_id').references(() => documents.id, { onDelete: 'set null' }),
  /** The description the proposal was written against: accepting needs it unchanged. */
  baseDescription: text('base_description').notNull(),
  description: text('description').notNull(),
  why: text('why').notNull(),
  state: text('state', { enum: DESCRIPTION_PROPOSAL_STATES }).notNull().default('pending'),
  rejectReason: text('reject_reason'),
  decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: integer('decided_at', { mode: 'number' }),
  createdAt: timestamp('created_at')
}, t => [
  index('issue_description_proposals_issue_idx').on(t.issueId, t.state)
])
