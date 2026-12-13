import { Effect, Schema, SchemaGetter } from 'effect'

/** Priority values as stored. 0 means "no priority" and sorts last. */
export const PRIORITIES = [
  { value: 0, label: 'No priority' },
  { value: 1, label: 'Urgent' },
  { value: 2, label: 'High' },
  { value: 3, label: 'Medium' },
  { value: 4, label: 'Low' }
] as const
export type Priority = typeof PRIORITIES[number]['value']

export const TITLE_MAX = 255
export const DESCRIPTION_MAX = 10_000

/** How long a deleted issue stays in the trash (restorable) before it is purged for good. */
export const TRASH_DAYS = 30

export function issueIdentifier(teamKey: string, number: number): string {
  return `${teamKey}-${number}`
}

// Up to 9 digits keeps the number a safe integer and the team key bounded like deriveTeamKey's.
const IDENTIFIER_PATTERN = /^([A-Za-z]{1,10})-([1-9]\d{0,8})$/

/** "eng-42" → { teamKey: 'ENG', number: 42 }; null if it isn't an identifier. */
export function parseIssueIdentifier(value: string): { teamKey: string, number: number } | null {
  const match = IDENTIFIER_PATTERN.exec(value)
  if (!match) {
    return null
  }
  return { teamKey: match[1]!.toUpperCase(), number: Number(match[2]) }
}

const priorityRank = (priority: number) => priority === 0 ? 5 : priority

/** Default list order: urgent → low, then no priority; newest first within a priority. */
export function compareIssues(a: { priority: number, createdAt: number }, b: { priority: number, createdAt: number }): number {
  return priorityRank(a.priority) - priorityRank(b.priority) || b.createdAt - a.createdAt
}

/** One group per state in workflow order (empty groups included), each sorted with compareIssues. */
export function groupIssuesByState<S extends { id: string }, I extends { stateId: string, priority: number, createdAt: number }>(
  states: readonly S[],
  issues: readonly I[]
): { state: S, issues: I[] }[] {
  return states.map(state => ({
    state,
    issues: issues.filter(issue => issue.stateId === state.id).sort(compareIssues)
  }))
}

const Title = Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter a title' }), Schema.isMaxLength(TITLE_MAX))
const Description = Schema.String.check(Schema.isMaxLength(DESCRIPTION_MAX))
const Priority = Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 4 }))
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const MaybeId = Schema.NullOr(Id)

export const LABELS_PER_ISSUE_MAX = 20
/** The issue's whole set of labels; repeats are dropped before counting. */
const LabelIds = Schema.Array(Id).check(Schema.isMaxLength(LABELS_PER_ISSUE_MAX * 5)).pipe(
  Schema.decodeTo(
    Schema.mutable(Schema.Array(Schema.String)).check(
      Schema.isMaxLength(LABELS_PER_ISSUE_MAX, { message: `An issue can have up to ${LABELS_PER_ISSUE_MAX} labels` })
    ),
    { decode: SchemaGetter.transform(ids => [...new Set(ids)]), encode: SchemaGetter.transform(ids => ids) }
  )
)

// Fields are `optionalKey` (absent, never undefined): JSON has no undefined, and the HttpApi
// JSON codec would read `null` as undefined for an `optional` field, accepting `null` where
// zod refused it. MCP tool arguments and test inputs may hold undefined fields, so their
// callers drop those keys before decoding (`withoutUndefined`). Unknown keys are dropped.
export const CreateIssuePayload = Schema.Struct({
  title: Title,
  description: Schema.optionalKey(Description),
  stateId: Schema.optionalKey(Id),
  priority: Priority.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  assigneeId: Schema.optionalKey(MaybeId),
  parentId: Schema.optionalKey(MaybeId),
  labelIds: Schema.optionalKey(LabelIds),
  projectId: Schema.optionalKey(MaybeId)
})
/** What a client sends to create an issue. */
export type CreateIssueInput = typeof CreateIssuePayload.Encoded
export type NewIssueInput = typeof CreateIssuePayload.Type

export const UpdateIssuePayload = Schema.Struct({
  title: Schema.optionalKey(Title),
  description: Schema.optionalKey(Description),
  stateId: Schema.optionalKey(Id),
  priority: Schema.optionalKey(Priority),
  assigneeId: Schema.optionalKey(MaybeId),
  parentId: Schema.optionalKey(MaybeId),
  labelIds: Schema.optionalKey(LabelIds),
  projectId: Schema.optionalKey(MaybeId),
  /** Must be a milestone of the project the issue ends up in. Changing the project clears it. */
  milestoneId: Schema.optionalKey(MaybeId)
}).check(Schema.makeFilter(patch => Object.keys(patch).length > 0 || 'Nothing to update'))

/** `input` without its undefined fields, as zod's `.optional()` read them: absent. */
export const withoutUndefined = (input: unknown): unknown =>
  input !== null && typeof input === 'object' && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
    : input
/** A change to an issue (after normalization: trimmed title, unique labels). */
export type UpdateIssueInput = typeof UpdateIssuePayload.Type
