import { Schema } from 'effect'
import { SESSION_STATES } from '#layers/agents/shared/sessions'
import {
  AXIS_LEVELS, IDEA_STATES, NOTE_MAX, PROPOSAL_KINDS, PROPOSAL_STATES, REFERENCE_KINDS, REFERENCE_TITLE_MAX, REFERENCE_URL_MAX, REFERENCES_MAX
} from './ideas'
import { isHttpUrl } from './references'
import { DISCARD_REASON_MAX, ProposalPayload } from './proposals'

// The ideas API's schemas (M4 S2). Optional request fields are `optionalKey`: JSON has no undefined.

export const IdeaStateSchema = Schema.Literals(IDEA_STATES)

/** At most 30 captures per workspace per hour (D6). */
export const CAPTURES_PER_HOUR_MAX = 30
export const CAPTURE_WINDOW_MS = 60 * 60 * 1000
/** `reason` of the 429 a capture over the limit gets. */
export const CAPTURE_LIMIT_REASON = 'CaptureLimit'
export const IDEA_SEARCH_MAX = 100

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const Note = Schema.Trim.check(
  Schema.isMinLength(1, { message: 'Write a note' }),
  Schema.isMaxLength(NOTE_MAX, { message: `Use at most ${NOTE_MAX} characters` })
)

const ReferenceInput = Schema.Struct({
  url: Schema.Trim.check(
    Schema.isMaxLength(REFERENCE_URL_MAX, { message: `Use at most ${REFERENCE_URL_MAX} characters` }),
    Schema.makeFilter((url: string) => isHttpUrl(url) || 'Use an http or https link')
  ),
  title: Schema.optionalKey(Schema.Trim.check(Schema.isMaxLength(REFERENCE_TITLE_MAX, { message: `Use at most ${REFERENCE_TITLE_MAX} characters` })))
})

export const CaptureIdeaPayload = Schema.Struct({
  note: Note,
  references: Schema.optionalKey(Schema.Array(ReferenceInput).check(Schema.isMaxLength(REFERENCES_MAX, { message: `Add at most ${REFERENCES_MAX} links` }))),
  /** The capturing device's key: a resend returns the stored idea (D15). */
  clientKey: Schema.String.check(Schema.isPattern(UUID, { message: 'Use a UUID' }))
})
export type CaptureIdeaInput = typeof CaptureIdeaPayload.Encoded
export type CaptureIdeaData = typeof CaptureIdeaPayload.Type

/**
 * Accepting a proposal (S6). `edits` replaces payload fields (checked under S5's schema for the
 * proposal's kind; state `edited`). `baseVersions` are the document versions the person was
 * shown, by document id; they default to the versions stored with the proposal.
 */
export const AcceptProposalPayload = Schema.Struct({
  edits: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  baseVersions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number))
})
export type AcceptProposalInput = typeof AcceptProposalPayload.Encoded

export const RejectProposalPayload = Schema.Struct({
  reason: Schema.optionalKey(Schema.Trim.check(Schema.isMaxLength(DISCARD_REASON_MAX, { message: `Use at most ${DISCARD_REASON_MAX} characters` })))
})
export type RejectProposalInput = typeof RejectProposalPayload.Encoded

/** Who captured it; null once their account is gone. */
export const IdeaAuthor = Schema.Struct({ id: Schema.String, name: Schema.String })

export const IdeaReference = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  kind: Schema.Literals(REFERENCE_KINDS),
  title: Schema.NullOr(Schema.String),
  timestampSeconds: Schema.NullOr(Schema.Number)
})
export type IdeaReference = typeof IdeaReference.Type

/** An idea in a list: no note, references or proposals. */
export const IdeaSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  state: IdeaStateSchema,
  /** Why evaluation is waiting or stopped, in plain words. */
  evaluationNote: Schema.NullOr(Schema.String),
  /** The research's one-sentence answer. */
  answer: Schema.NullOr(Schema.String),
  archivedReason: Schema.NullOr(Schema.String),
  round: Schema.Number,
  createdBy: Schema.NullOr(IdeaAuthor),
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  updatedAt: Schema.Number
})
export type IdeaSummary = typeof IdeaSummary.Type
export const IdeaSummaries = Schema.mutable(Schema.Array(IdeaSummary))

const AxisSchema = Schema.Struct({ level: Schema.Literals(AXIS_LEVELS), reason: Schema.String })

export const IdeaProposal = Schema.Struct({
  id: Schema.String,
  round: Schema.Number,
  kind: Schema.Literals(PROPOSAL_KINDS),
  state: Schema.Literals(PROPOSAL_STATES),
  why: Schema.String,
  changes: Schema.Array(Schema.String),
  axes: Schema.Struct({ fit: AxisSchema, evidence: AxisSchema, effort: AxisSchema, reversibility: AxisSchema }),
  /** The kind's payload (S5); an `enrich_project`'s documents carry the `baseVersion` recorded at submission. */
  payload: ProposalPayload,
  /** What accepting created, per payload item (S6). */
  applied: Schema.NullOr(Schema.Unknown),
  applyError: Schema.NullOr(Schema.String),
  rejectReason: Schema.NullOr(Schema.String),
  decidedAt: Schema.NullOr(Schema.Number),
  createdAt: Schema.Number,
  revisedAt: Schema.NullOr(Schema.Number)
})
export type IdeaProposal = typeof IdeaProposal.Type

/** The idea's latest evaluation session, as the idea's panel shows it. */
export const IdeaEvaluation = Schema.Struct({
  sessionId: Schema.String,
  state: Schema.Literals(SESSION_STATES),
  costUsd: Schema.Number,
  /** The pending question while the session awaits input. */
  question: Schema.NullOr(Schema.String)
})
export type IdeaEvaluation = typeof IdeaEvaluation.Type

export const IdeaDetail = Schema.Struct({
  ...IdeaSummary.fields,
  note: Schema.String,
  references: Schema.Array(IdeaReference),
  /** Every round's, newest round first. */
  proposals: Schema.Array(IdeaProposal),
  evaluation: Schema.NullOr(IdeaEvaluation),
  researchDoc: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String }))
})
export type IdeaDetail = typeof IdeaDetail.Type

export interface IdeaFilter {
  state?: typeof IdeaStateSchema.Type
  /** Matched with `LIKE` in the title, the note, and reference titles and URLs. */
  q?: string
}
