import { describe, expect, it } from 'vitest'
import { READINESS_FIELDS, READINESS_GATE, readinessVerdict } from './readiness'
import type { ReadinessField, ReadinessScores } from './readiness'

// The rubric's gate (M5 S1): at least 13 of 18, and neither acceptance criteria nor scope at 0.

/** Every field at `score`, then the given overrides. */
const scores = (score: 0 | 1 | 2, overrides: Partial<Record<ReadinessField, 0 | 1 | 2>> = {}): ReadinessScores =>
  Object.fromEntries(READINESS_FIELDS.map(field => [field, { score: overrides[field] ?? score, reason: `About ${field}` }])) as ReadinessScores

describe('readinessVerdict', () => {
  it('lists the 9 fields in the rubric\'s order', () => {
    expect(READINESS_FIELDS).toEqual(['problem', 'acceptance', 'scope', 'clarity', 'anchors', 'dependencies', 'risks', 'size', 'verify'])
    expect(READINESS_GATE).toEqual({ minimum: 13, outOf: 18, neverZero: ['acceptance', 'scope'] })
  })

  it.each([
    ['all 2s', scores(2), 'ready', 18, [], []],
    ['exactly 13', scores(2, { anchors: 0, risks: 1, size: 1, verify: 1 }), 'ready', 13, ['anchors'], []],
    ['12, one short of the gate', scores(2, { anchors: 0, risks: 0, verify: 0 }), 'needsInfo', 12, ['anchors', 'risks', 'verify'], ['anchors', 'risks', 'verify']],
    ['17 with acceptance at 0', scores(2, { acceptance: 0, problem: 1 }), 'needsInfo', 15, ['acceptance'], ['acceptance']],
    ['scope at 0', scores(2, { scope: 0 }), 'needsInfo', 16, ['scope'], ['scope']],
    ['all 0s', scores(0), 'needsInfo', 0, [...READINESS_FIELDS], ['acceptance', 'scope', 'problem', 'clarity', 'anchors', 'dependencies', 'risks', 'size', 'verify']]
  ] as const)('%s', (_name, given, verdict, total, zeros, holding) => {
    expect(readinessVerdict(given)).toEqual({ verdict, total, zeros, holding })
  })

  it('holds back with the fields below 2, acceptance and scope first, when only the total misses', () => {
    const result = readinessVerdict(scores(1, { problem: 2, clarity: 2, size: 2 }))
    expect(result).toMatchObject({ verdict: 'needsInfo', total: 12, zeros: [] })
    expect(result.holding).toEqual(['acceptance', 'scope', 'anchors', 'dependencies', 'risks', 'verify'])
  })
})
