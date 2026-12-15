import { Schema } from 'effect'
import { AXIS_LEVELS, ANSWER_MAX, MESSAGE_MAX } from './ideas'

// The proposals an evaluation submits (M4 S5, D12), validated on the server with Effect Schema.
// No total or score exists anywhere (milestone D19): only the four axes, each a level with a reason.

export const PROPOSALS_MAX = 5
export const WHY_MAX = 300
export const CHANGES_MAX = 6
export const CHANGE_MAX = 200
export const AXIS_REASON_MAX = 200
export const ENRICH_DOCUMENTS_MAX = 3
export const ENRICH_BODY_MAX = 50_000
export const ENRICH_DOCUMENT_TITLE_MAX = 200
export const ISSUES_MAX = 10
export const ISSUE_TITLE_MAX = 200
export const ISSUE_DESCRIPTION_MAX = 10_000
export const PROJECT_NAME_MAX = 100
export const PROJECT_DESCRIPTION_MAX = 500
export const PITCH_MAX = 50_000
export const DISCARD_REASON_MAX = 500

const bounded = (min: number, max: number, what: string) => Schema.Trim.check(
  Schema.isMinLength(min, { message: `${what}: use at least ${min} character${min === 1 ? '' : 's'}` }),
  Schema.isMaxLength(max, { message: `${what}: use at most ${max} characters` })
)

/** At most `max` characters, may be empty. */
const atMost = (max: number, what: string) => Schema.String.check(Schema.isMaxLength(max, { message: `${what}: use at most ${max} characters` }))

const Level = Schema.Literals(AXIS_LEVELS)
export const AxisSchema = Schema.Struct({ level: Level, reason: bounded(1, AXIS_REASON_MAX, 'reason') })
export const AxesSchema = Schema.Struct({ fit: AxisSchema, evidence: AxisSchema, effort: AxisSchema, reversibility: AxisSchema })

const Why = bounded(1, WHY_MAX, 'why')
const Changes = Schema.Array(bounded(1, CHANGE_MAX, 'change')).check(
  Schema.isMinLength(1, { message: 'changes: list at least 1 change' }),
  Schema.isMaxLength(CHANGES_MAX, { message: `changes: list at most ${CHANGES_MAX}` })
)

/** The documents an `enrich_project` writes: kinds an agent may propose (spec | decision | note | research). */
export const ENRICH_DOC_KINDS = ['spec', 'decision', 'note', 'research'] as const

/**
 * Why an `enrich_project` may not update an existing document, or null when it may: guidance
 * changes only when a person keeps a correction (D21), and an update keeps the document's kind
 * (what the person approves is what is written).
 */
export function enrichTargetProblem(target: { id: string, kind: string }, proposedKind: string): string | null {
  if (target.kind === 'guidance') {
    return `Document ${target.id} is a guidance document: guidance changes only when a person keeps a correction, never through a proposal`
  }
  if (target.kind !== proposedKind) {
    return `Document ${target.id} is a ${target.kind}, not a ${proposedKind}: an update keeps the document's kind`
  }
  return null
}

const EnrichDocument = Schema.Struct({
  /** The existing document to update, or null for a new one. */
  documentId: Schema.NullOr(Schema.String),
  title: bounded(1, ENRICH_DOCUMENT_TITLE_MAX, 'title'),
  kind: Schema.Literals(ENRICH_DOC_KINDS),
  body: atMost(ENRICH_BODY_MAX, 'body')
})

const Documents = <S extends Schema.Top>(item: S) => Schema.Array(item).check(
  Schema.isMinLength(1, { message: 'documents: list at least 1 document' }),
  Schema.isMaxLength(ENRICH_DOCUMENTS_MAX, { message: `documents: list at most ${ENRICH_DOCUMENTS_MAX}` })
)

const EnrichPayload = Schema.Struct({ projectId: Schema.String, documents: Documents(EnrichDocument) })
/** What is stored: the server adds each existing document's `version` at submission as its base. */
const StoredEnrichPayload = Schema.Struct({
  projectId: Schema.String,
  documents: Documents(Schema.Struct({ ...EnrichDocument.fields, baseVersion: Schema.NullOr(Schema.Number) }))
})

const Issue = Schema.Struct({ title: bounded(1, ISSUE_TITLE_MAX, 'title'), description: atMost(ISSUE_DESCRIPTION_MAX, 'description') })
const CreateIssuesPayload = Schema.Struct({
  projectId: Schema.String,
  teamKey: Schema.Trim.check(Schema.isMinLength(1, { message: 'teamKey: name a team' })),
  issues: Schema.Array(Issue).check(
    Schema.isMinLength(1, { message: 'issues: list at least 1 issue' }),
    Schema.isMaxLength(ISSUES_MAX, { message: `issues: list at most ${ISSUES_MAX}` })
  )
})

const NewProjectPayload = Schema.Struct({
  name: bounded(1, PROJECT_NAME_MAX, 'name'),
  description: atMost(PROJECT_DESCRIPTION_MAX, 'description'),
  pitch: atMost(PITCH_MAX, 'pitch')
})

const DiscardPayload = Schema.Struct({ reason: bounded(1, DISCARD_REASON_MAX, 'reason') })

const common = { why: Why, changes: Changes, axes: AxesSchema }

/** One proposal as the agent submits it, by `kind`. Unknown fields (a `score`) are refused where it is decoded. */
export const ProposalInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('enrich_project'), ...common, payload: EnrichPayload }),
  Schema.Struct({ kind: Schema.Literal('create_issues'), ...common, payload: CreateIssuesPayload }),
  Schema.Struct({ kind: Schema.Literal('new_project'), ...common, payload: NewProjectPayload }),
  Schema.Struct({ kind: Schema.Literal('discard'), ...common, payload: DiscardPayload })
])
export type ProposalInput = typeof ProposalInput.Type

/** The `submit_proposals` arguments: 1–5 proposals, at most one of them a discard. */
export const SubmitProposalsPayload = Schema.Struct({
  researchDocumentId: Schema.Trim.check(Schema.isMinLength(1, { message: 'researchDocumentId: give the research document\'s id' })),
  answer: bounded(1, ANSWER_MAX, 'answer'),
  proposals: Schema.Array(ProposalInput).check(
    Schema.isMinLength(1, { message: 'proposals: submit at least 1' }),
    Schema.isMaxLength(PROPOSALS_MAX, { message: `proposals: submit at most ${PROPOSALS_MAX}` }),
    Schema.makeFilter((proposals: readonly ProposalInput[]) => proposals.filter(p => p.kind === 'discard').length <= 1 || 'proposals: at most one can be a discard')
  )
})
export type SubmitProposalsInput = typeof SubmitProposalsPayload.Type

/**
 * `revise_proposal` (S9): the proposal, in S5's schema, replaces the one the reply was about.
 * The note is the agent's message in the proposal's thread.
 */
export const ReviseProposalPayload = Schema.Struct({
  proposalId: Schema.Trim.check(Schema.isMinLength(1, { message: 'proposalId: give the proposal\'s id' })),
  note: bounded(1, MESSAGE_MAX, 'note'),
  proposal: ProposalInput
})
export type ReviseProposalInput = typeof ReviseProposalPayload.Type

/** `settle_proposal` (S9): the reply needs no change; the note says why. */
export const SettleProposalPayload = Schema.Struct({
  proposalId: Schema.Trim.check(Schema.isMinLength(1, { message: 'proposalId: give the proposal\'s id' })),
  note: bounded(1, MESSAGE_MAX, 'note')
})
export type SettleProposalInput = typeof SettleProposalPayload.Type

/** A proposal's payload as a person may edit it when accepting (S6), by `kind`: the S5 schema, without the stored bases. */
export const PAYLOAD_INPUTS = {
  enrich_project: EnrichPayload,
  create_issues: CreateIssuesPayload,
  new_project: NewProjectPayload,
  discard: DiscardPayload
} as const

/** What accepting created, one entry per payload item (S6): a document, an issue or a project. */
export type AppliedItem
  = | { item: number, documentId: string }
    | { item: number, issueKey: string }
    | { item: number, projectId: string }

/**
 * What the `applied` column holds as JSON (S6): what accepting created, and whether the stored
 * payload is the person's edit, so a retry without `edits` still ends `edited`. The API shows
 * only `items`.
 */
export interface StoredApplied {
  edited: boolean
  items: AppliedItem[]
}

/** The payload of a stored proposal, by shape (its `kind` is next to it). */
export const ProposalPayload = Schema.Union([StoredEnrichPayload, CreateIssuesPayload, NewProjectPayload, DiscardPayload])
export type ProposalPayload = typeof ProposalPayload.Type
