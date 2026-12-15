// What the issue page and the issue lists show of an issue's readiness (M5 S4). Pure, so the
// rules are unit-tested without Vue.
import type { ReadinessView } from '#layers/readiness/shared/api'
import { READINESS_FIELD_LABELS, READINESS_FIELDS, READINESS_GATE } from '#layers/readiness/shared/readiness'
import type { ReadinessField, ReadinessVerdict } from '#layers/readiness/shared/readiness'
import type { SuggestionField } from '#layers/readiness/shared/domain'

export const NEEDS_INFO = 'Needs info'

/** The headline: the verdict, or why there is none yet; `busy` while a check is waiting. */
export function readinessStatus(view: ReadinessView | null): { label: string, tone: 'neutral' | 'success' | 'warning', busy: boolean } {
  const busy = view?.state === 'pending'
  if (!view || view.verdict === null) {
    return { label: busy ? 'Checking…' : 'Not checked yet', tone: 'neutral', busy }
  }
  return view.verdict === 'ready' ? { label: 'Ready', tone: 'success', busy } : { label: NEEDS_INFO, tone: 'warning', busy }
}

export interface FieldRow {
  field: ReadinessField
  label: string
  score: number
  reason: string
  /** It keeps the issue under the gate. */
  holding: boolean
}

/** The nine fields, those holding it first (acceptance and scope lead), then the rest in the rubric's order. */
export function fieldRows(view: ReadinessView | null): FieldRow[] {
  const scores = view?.scores
  if (!scores) return []
  const holding = new Set<ReadinessField>(view.holding)
  const row = (field: ReadinessField): FieldRow => ({ field, label: READINESS_FIELD_LABELS[field], score: scores[field].score, reason: scores[field].reason, holding: holding.has(field) })
  return [...view.holding.map(row), ...READINESS_FIELDS.filter(field => !holding.has(field)).map(row)]
}

/** A short line on the gate, for the section. */
export const GATE_LINE = `Ready at ${READINESS_GATE.minimum} of ${READINESS_GATE.outOf}, with acceptance criteria and scope above 0.`

export type ReadinessFilterValue = ReadinessVerdict | 'unscored'

export const READINESS_FILTER_OPTIONS: readonly { value: ReadinessFilterValue, label: string }[] = [
  { value: 'needsInfo', label: NEEDS_INFO },
  { value: 'ready', label: 'Ready' },
  { value: 'unscored', label: 'Not checked yet' }
]

/** Whether an issue with `verdict` (undefined: never scored) matches a filter value. */
export function matchesReadiness(verdict: ReadinessVerdict | undefined, value: string): boolean {
  return value === 'unscored' ? verdict === undefined : verdict === value
}

/** A triage suggestion as one line (M5 S6): the field, then what it proposes. */
export function suggestionLine(suggestion: { field: SuggestionField, label: string }): string {
  switch (suggestion.field) {
    case 'project': return `Project: ${suggestion.label}`
    case 'priority': return `Priority: ${suggestion.label}`
    case 'labels': return `Label: ${suggestion.label}`
    case 'duplicate': return `Possible duplicate of ${suggestion.label}`
  }
}

/** "ENG-42" → "ENG". */
export function teamKeyOf(identifier: string): string {
  return identifier.slice(0, identifier.lastIndexOf('-'))
}
