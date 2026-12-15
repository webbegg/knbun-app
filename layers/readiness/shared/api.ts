import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { READINESS_FIELDS, READINESS_VERDICTS, ReadinessScores } from './readiness'
import { DESCRIPTION_PROPOSAL_STATES, READINESS_STATES, SUGGESTION_FIELDS } from './domain'
import { DESCRIPTION_MAX } from '#layers/issues/shared/domain'
import { CreatedServerSession } from '#layers/agents/shared/sessions'

/** An issue's readiness as people read it (M5 S3, S4). */
export const ReadinessView = Schema.Struct({
  state: Schema.Literals(READINESS_STATES),
  /** Null until a first score. */
  scores: Schema.NullOr(ReadinessScores),
  total: Schema.NullOr(Schema.Number),
  verdict: Schema.NullOr(Schema.Literals(READINESS_VERDICTS)),
  /** The fields holding it under the gate, acceptance and scope first; empty when ready or unscored. */
  holding: Schema.Array(Schema.Literals(READINESS_FIELDS)),
  /** Why the last check gave no score (the earlier scores, if any, are kept). */
  abstainReason: Schema.NullOr(Schema.String),
  scoredAt: Schema.NullOr(Schema.Number),
  /** A check is waiting since then. */
  requestedAt: Schema.NullOr(Schema.Number),
  /** The title or description changed since the scores were given. */
  outOfDate: Schema.Boolean
})
export type ReadinessView = typeof ReadinessView.Type

/** A team's scored issues' verdicts, by issue id, for the badge and the filter (M5 S4). */
export const TeamVerdicts = Schema.Record(Schema.String, Schema.Literals(READINESS_VERDICTS))
export type TeamVerdicts = typeof TeamVerdicts.Type

/** A research session's proposed description, as people decide it (M5 S5). */
export const DescriptionProposalView = Schema.Struct({
  id: Schema.String,
  state: Schema.Literals(DESCRIPTION_PROPOSAL_STATES),
  description: Schema.String,
  why: Schema.String,
  /** The description it was written against: accepting needs the issue's to be the same. */
  baseDescription: Schema.String,
  researchDoc: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
  sessionId: Schema.NullOr(Schema.String),
  createdAt: Schema.Number
})
export type DescriptionProposalView = typeof DescriptionProposalView.Type

export const WHY_MAX = 300
export const REJECT_REASON_MAX = 500

/** What `propose_description` takes (the agent's raw arguments, decoded by the readiness layer). */
export const ProposeDescriptionPayload = Schema.Struct({
  researchDocumentId: Schema.String,
  description: Schema.String.check(Schema.isMaxLength(DESCRIPTION_MAX, { message: `description: at most ${DESCRIPTION_MAX} characters` })),
  why: Schema.Trim.check(
    Schema.isMinLength(1, { message: 'why: write one sentence' }),
    Schema.isMaxLength(WHY_MAX, { message: `why: at most ${WHY_MAX} characters` })
  )
})

/** Accepting: `description` given means the person edited it first (state `edited`). */
export const AcceptDescriptionPayload = Schema.Struct({
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(DESCRIPTION_MAX, { message: `Use at most ${DESCRIPTION_MAX} characters` })))
})
export const RejectDescriptionPayload = Schema.Struct({
  reason: Schema.optionalKey(Schema.Trim.check(Schema.isMaxLength(REJECT_REASON_MAX, { message: `Use at most ${REJECT_REASON_MAX} characters` })))
})

/** A triage suggestion as people decide it (M5 S6): what it proposes, its reason, and a label to read. */
export const TriageSuggestionView = Schema.Struct({
  id: Schema.String,
  field: Schema.Literals(SUGGESTION_FIELDS),
  /** A project id, a priority, label ids, or a duplicate's issue id. */
  value: Schema.Unknown,
  reason: Schema.String,
  /** The project's name, the priority, the labels' names, or the duplicate's identifier and title. */
  label: Schema.String
})
export type TriageSuggestionView = typeof TriageSuggestionView.Type

const issue = { slug: Schema.String, identifier: Schema.String }
const proposal = { ...issue, proposalId: Schema.String }
const suggestion = { ...issue, suggestionId: Schema.String }
const team = { slug: Schema.String, teamKey: Schema.String }

/**
 * Issues' readiness (M5). Anyone who can see the issue reads it and asks for a check; others
 * get 404. `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class ReadinessApi extends HttpApiGroup.make('readiness').add(
  /** The issue's readiness, or null when it was never scored. */
  HttpApiEndpoint.get('get', '/api/workspaces/:slug/issues/:identifier/readiness', { params: issue, success: Schema.NullOr(ReadinessView) }),
  /**
   * Asks for a check now, past the hourly limits (not past the daily budget). Answers at once
   * with the check pending; the score arrives as a live change. A busy agent leaves it pending
   * for the job; a reached budget or an unusable answer shows as the reason.
   */
  HttpApiEndpoint.post('check', '/api/workspaces/:slug/issues/:identifier/readiness', { params: issue, success: ReadinessView }),
  HttpApiEndpoint.get('team', '/api/workspaces/:slug/teams/:teamKey/readiness', { params: team, success: TeamVerdicts }),
  /**
   * "Research this" (M5 S5): owners and admins, only while the verdict is `needsInfo` (409
   * `NotBelowGate`). Starts M3's research session on the issue; M3's refusals apply.
   */
  HttpApiEndpoint.post('research', '/api/workspaces/:slug/issues/:identifier/readiness/research', { params: issue, success: CreatedServerSession }),
  /** The issue's pending description proposal, or null; anyone who can see the issue. */
  HttpApiEndpoint.get('proposal', '/api/workspaces/:slug/issues/:identifier/readiness/proposal', { params: issue, success: Schema.NullOr(DescriptionProposalView) }),
  /**
   * Writes the proposed (or edited) description as the approver (owners and admins), only if
   * the issue's description is still the proposal's base (409 `ProposalStale`).
   */
  HttpApiEndpoint.post('accept', '/api/workspaces/:slug/issues/:identifier/readiness/proposal/:proposalId/accept', { params: proposal, payload: AcceptDescriptionPayload, success: DescriptionProposalView }),
  HttpApiEndpoint.post('reject', '/api/workspaces/:slug/issues/:identifier/readiness/proposal/:proposalId/reject', { params: proposal, payload: RejectDescriptionPayload, success: DescriptionProposalView }),
  /** The issue's triage suggestions that still apply (M5 S6); anyone who can see the issue. */
  HttpApiEndpoint.get('suggestions', '/api/workspaces/:slug/issues/:identifier/suggestions', { params: issue, success: Schema.Array(TriageSuggestionView) }),
  /**
   * Applies it as the person (their rights to edit the issue apply). 409 `SuggestionDecided`, or
   * `SuggestionStale` when it no longer applies.
   */
  HttpApiEndpoint.post('acceptSuggestion', '/api/workspaces/:slug/issues/:identifier/suggestions/:suggestionId/accept', { params: suggestion, success: TriageSuggestionView }),
  HttpApiEndpoint.post('dismissSuggestion', '/api/workspaces/:slug/issues/:identifier/suggestions/:suggestionId/dismiss', { params: suggestion, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
