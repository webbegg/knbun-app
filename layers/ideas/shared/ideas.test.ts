import { describe, expect, it } from 'vitest'
import { ASIDE_EDITS_MAX, editsSize, IDEA_STATES, nextIdeaState, titleFromNote } from './ideas'
import type { IdeaEvent, IdeaState } from './ideas'

const events: IdeaEvent[] = [
  { type: 'evaluationStarted' },
  { type: 'evaluationStopped' },
  { type: 'proposalsSubmitted' },
  { type: 'allDecided', used: true },
  { type: 'allDecided', used: false },
  { type: 'discarded' },
  { type: 'reopened' }
]
const label = (e: IdeaEvent) => e.type === 'allDecided' ? `allDecided(used: ${e.used})` : e.type

/** S1's table: every allowed (state, event) pair; anything else is refused (null). */
function expected(state: IdeaState, e: IdeaEvent): IdeaState | null {
  switch (e.type) {
    case 'evaluationStarted': return state === 'new' ? 'evaluating' : null
    case 'evaluationStopped': return state === 'evaluating' ? 'new' : null
    case 'proposalsSubmitted': return state === 'evaluating' ? 'proposed' : null
    case 'allDecided': return state === 'proposed' ? (e.used ? 'resolved' : 'archived') : null
    case 'discarded': return state === 'proposed' ? 'archived' : null
    case 'reopened': return state === 'archived' || state === 'resolved' ? 'new' : null
  }
}

describe('nextIdeaState (M4 S1)', () => {
  for (const state of IDEA_STATES) {
    for (const event of events) {
      it(`${state} + ${label(event)} → ${expected(state, event) ?? 'refused'}`, () => {
        expect(nextIdeaState(state, event)).toBe(expected(state, event))
      })
    }
  }
})

describe('titleFromNote (M4 S1)', () => {
  it('takes the first non-empty line, trimmed', () => {
    expect(titleFromNote('\n  Podcast on local-first sync  \nmore detail')).toBe('Podcast on local-first sync')
  })

  it('cuts a long first line to 80 characters', () => {
    const title = titleFromNote('x'.repeat(200))
    expect(title).toHaveLength(80)
    expect(title.endsWith('…')).toBe(true)
  })
})

describe('editsSize (R1-001)', () => {
  it('counts string characters, not their JSON escapes', () => {
    const body = '"\n'.repeat(25_000)
    const edits = { documents: [0, 1, 2].map(() => ({ title: 't', body })) }
    expect(JSON.stringify(edits).length).toBeGreaterThan(ASIDE_EDITS_MAX)
    expect(editsSize(edits)).toBeLessThanOrEqual(ASIDE_EDITS_MAX)
    expect(editsSize({ body: '\u0000'.repeat(10) })).toBe(1 + 4 + 10)
  })

  it('counts keys and non-string values, and grows with what is held', () => {
    expect(editsSize({ ab: ['c', 1, true, null] })).toBe(1 + 2 + 1 + 1 + 1 + 1 + 1)
    expect(editsSize({ name: 'x'.repeat(ASIDE_EDITS_MAX) })).toBeGreaterThan(ASIDE_EDITS_MAX)
  })

  it('measures a huge array without throwing, so the draft is refused with a 400, not a 500 (round-2 re-review R4-001)', () => {
    const huge = { items: Array.from({ length: 300_000 }, () => 0) }
    expect(() => editsSize(huge)).not.toThrow()
    expect(editsSize(huge)).toBeGreaterThan(ASIDE_EDITS_MAX)
  })
})
