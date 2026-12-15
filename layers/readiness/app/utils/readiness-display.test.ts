import { describe, expect, it } from 'vitest'
import type { ReadinessView } from '#layers/readiness/shared/api'
import { READINESS_FIELDS } from '#layers/readiness/shared/readiness'
import type { ReadinessScores } from '#layers/readiness/shared/readiness'
import { READINESS_FILTER_OPTIONS, fieldRows, matchesReadiness, readinessStatus, suggestionLine, teamKeyOf } from './readiness-display'

// What the issue page and the lists show of an issue's readiness (M5 S4).

const scores = (score: 0 | 1 | 2, overrides: Partial<Record<keyof ReadinessScores, 0 | 1 | 2>> = {}): ReadinessScores =>
  Object.fromEntries(READINESS_FIELDS.map(f => [f, { score: overrides[f] ?? score, reason: `About ${f}` }])) as ReadinessScores
const view = (patch: Partial<ReadinessView> = {}): ReadinessView => ({
  state: 'scored', scores: scores(2), total: 18, verdict: 'ready', holding: [], abstainReason: null, scoredAt: 1000, requestedAt: null, outOfDate: false, ...patch
})

describe('readinessStatus', () => {
  it.each([
    ['never checked', null, { label: 'Not checked yet', tone: 'neutral', busy: false }],
    ['a first check waiting', view({ state: 'pending', scores: null, total: null, verdict: null }), { label: 'Checking…', tone: 'neutral', busy: true }],
    ['ready', view(), { label: 'Ready', tone: 'success', busy: false }],
    ['below the gate', view({ verdict: 'needsInfo', total: 12 }), { label: 'Needs info', tone: 'warning', busy: false }],
    ['ready, checking again', view({ state: 'pending' }), { label: 'Ready', tone: 'success', busy: true }],
    ['no usable answer yet', view({ state: 'abstained', scores: null, total: null, verdict: null, abstainReason: 'The agent is busy' }), { label: 'Not checked yet', tone: 'neutral', busy: false }]
  ] as const)('%s', (_name, given, expected) => {
    expect(readinessStatus(given)).toEqual(expected)
  })
})

describe('fieldRows', () => {
  it('lists the fields holding it first, in the gate\'s order, then the rest in the rubric\'s order, with labels', () => {
    const rows = fieldRows(view({ scores: scores(2, { scope: 0, verify: 1 }), verdict: 'needsInfo', holding: ['scope'] }))
    expect(rows.map(r => r.field)).toEqual(['scope', 'problem', 'acceptance', 'clarity', 'anchors', 'dependencies', 'risks', 'size', 'verify'])
    expect(rows[0]).toEqual({ field: 'scope', label: 'Scope', score: 0, reason: 'About scope', holding: true })
    expect(rows[8]).toMatchObject({ label: 'How to verify', score: 1, holding: false })
  })

  it('is empty without scores', () => {
    expect(fieldRows(view({ scores: null }))).toEqual([])
    expect(fieldRows(null)).toEqual([])
  })
})

describe('the readiness filter', () => {
  it('offers Needs info, Ready and Not checked yet', () => {
    expect(READINESS_FILTER_OPTIONS).toEqual([
      { value: 'needsInfo', label: 'Needs info' }, { value: 'ready', label: 'Ready' }, { value: 'unscored', label: 'Not checked yet' }
    ])
  })

  it('matches a verdict, and "not checked yet" for an issue with none', () => {
    expect(matchesReadiness('needsInfo', 'needsInfo')).toBe(true)
    expect(matchesReadiness('ready', 'needsInfo')).toBe(false)
    expect(matchesReadiness(undefined, 'unscored')).toBe(true)
    expect(matchesReadiness('ready', 'unscored')).toBe(false)
    expect(matchesReadiness(undefined, 'ready')).toBe(false)
  })
})

describe('suggestionLine', () => {
  it('names the field, then what it proposes', () => {
    expect(suggestionLine({ field: 'project', label: 'Launch' })).toBe('Project: Launch')
    expect(suggestionLine({ field: 'priority', label: 'High' })).toBe('Priority: High')
    expect(suggestionLine({ field: 'labels', label: 'Bug' })).toBe('Label: Bug')
    expect(suggestionLine({ field: 'duplicate', label: 'ENG-4 Add search' })).toBe('Possible duplicate of ENG-4 Add search')
  })
})

describe('teamKeyOf', () => {
  it('takes the team key from an identifier', () => {
    expect(teamKeyOf('ENG-42')).toBe('ENG')
    expect(teamKeyOf('A-B-7')).toBe('A-B')
  })
})
