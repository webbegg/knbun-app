import { Schema } from 'effect'

/**
 * The readiness rubric (M5 S1, milestone M5): nine fields, each scored 0–2 with a reason, in
 * this order. A reason says what is there or what is missing.
 */
export const READINESS_FIELDS = ['problem', 'acceptance', 'scope', 'clarity', 'anchors', 'dependencies', 'risks', 'size', 'verify'] as const
export type ReadinessField = (typeof READINESS_FIELDS)[number]

/** What each field asks, as people read it. */
export const READINESS_FIELD_LABELS: Record<ReadinessField, string> = {
  problem: 'Problem',
  acceptance: 'Acceptance criteria',
  scope: 'Scope',
  clarity: 'Clarity',
  anchors: 'Code pointers',
  dependencies: 'Dependencies and duplicates',
  risks: 'Risks',
  size: 'Size',
  verify: 'How to verify'
}

/** Ready at `minimum` of `outOf` or more, with none of `neverZero` at 0 (M5 D3). */
export const READINESS_GATE = { minimum: 13, outOf: 18, neverZero: ['acceptance', 'scope'] as ReadinessField[] } as const

export const READINESS_SCORES = [0, 1, 2] as const
export type ReadinessScore = (typeof READINESS_SCORES)[number]
export const READINESS_REASON_MAX = 200

export const READINESS_VERDICTS = ['ready', 'needsInfo'] as const
export type ReadinessVerdict = (typeof READINESS_VERDICTS)[number]

export const FieldScore = Schema.Struct({
  score: Schema.Literals(READINESS_SCORES),
  reason: Schema.String.check(
    Schema.isMinLength(1, { message: 'reason: write one' }),
    Schema.isMaxLength(READINESS_REASON_MAX, { message: `reason: at most ${READINESS_REASON_MAX} characters` })
  )
})
export type FieldScore = typeof FieldScore.Type

/** The nine scores, exactly: a missing or extra field is refused. */
export const ReadinessScores = Schema.Struct(
  Object.fromEntries(READINESS_FIELDS.map(field => [field, FieldScore])) as { [K in ReadinessField]: typeof FieldScore }
)
export type ReadinessScores = typeof ReadinessScores.Type

/**
 * The verdict over the scores: `ready` at the gate, else `needsInfo`. `zeros` are the fields
 * at 0. `holding` are the fields that keep it under the gate, acceptance and scope first, then
 * in the rubric's order: the never-zero fields at 0 when the total is enough, or every field
 * below 2 when it is not. Empty when ready.
 */
export function readinessVerdict(scores: ReadinessScores): { verdict: ReadinessVerdict, total: number, zeros: ReadinessField[], holding: ReadinessField[] } {
  const total = READINESS_FIELDS.reduce((sum, field) => sum + scores[field].score, 0)
  const zeros = READINESS_FIELDS.filter(field => scores[field].score === 0)
  const gated: readonly ReadinessField[] = READINESS_GATE.neverZero
  const zeroGated = zeros.filter(field => gated.includes(field))
  const short = total < READINESS_GATE.minimum
  if (!short && zeroGated.length === 0) {
    return { verdict: 'ready', total, zeros, holding: [] }
  }
  const holds = (field: ReadinessField) => short ? scores[field].score < 2 : zeroGated.includes(field)
  const ordered = [...gated, ...READINESS_FIELDS.filter(field => !gated.includes(field))]
  return { verdict: 'needsInfo', total, zeros, holding: ordered.filter(holds) }
}
