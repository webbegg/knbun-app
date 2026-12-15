import { describe, expect, it } from 'vitest'
import { WORD_DIFF_MAX_WORDS, wordDiff } from './word-diff'

const segments = (current: string, proposed: string) => {
  const diff = wordDiff(current, proposed)
  if (diff.tooLong) throw new Error('unexpectedly too long')
  return diff.segments
}

describe('wordDiff', () => {
  it('marks identical text as one equal segment', () => {
    expect(segments('the quick fox', 'the quick fox')).toEqual([{ type: 'equal', text: 'the quick fox' }])
  })

  it('marks an insertion as added', () => {
    expect(segments('the fox', 'the quick fox')).toEqual([
      { type: 'equal', text: 'the ' },
      { type: 'added', text: 'quick ' },
      { type: 'equal', text: 'fox' }
    ])
  })

  it('marks a deletion as removed', () => {
    expect(segments('the quick fox', 'the fox')).toEqual([
      { type: 'equal', text: 'the ' },
      { type: 'removed', text: 'quick ' },
      { type: 'equal', text: 'fox' }
    ])
  })

  it('marks a replacement as removed then added', () => {
    expect(segments('the quick fox', 'the slow fox')).toEqual([
      { type: 'equal', text: 'the ' },
      { type: 'removed', text: 'quick ' },
      { type: 'added', text: 'slow ' },
      { type: 'equal', text: 'fox' }
    ])
  })

  it('merges neighbouring words of the same kind into one segment', () => {
    expect(segments('a b c d', 'a x y d')).toEqual([
      { type: 'equal', text: 'a ' },
      { type: 'removed', text: 'b c ' },
      { type: 'added', text: 'x y ' },
      { type: 'equal', text: 'd' }
    ])
  })

  it('keeps the proposed text’s line breaks and never glues words at the end', () => {
    expect(segments('# Title\nold body', '# Title\nnew body')).toEqual([
      { type: 'equal', text: '# Title\n' },
      { type: 'removed', text: 'old ' },
      { type: 'added', text: 'new ' },
      { type: 'equal', text: 'body' }
    ])
    expect(segments('a b', 'a')).toEqual([
      { type: 'equal', text: 'a ' },
      { type: 'removed', text: 'b' }
    ])
  })

  it('handles an empty side', () => {
    expect(segments('', 'new text')).toEqual([{ type: 'added', text: 'new text' }])
    expect(segments('old text', '')).toEqual([{ type: 'removed', text: 'old text' }])
    expect(segments('', '')).toEqual([])
  })

  it('compares words, not spacing', () => {
    expect(segments('a  b', 'a b')).toEqual([{ type: 'equal', text: 'a b' }])
  })

  it('rebuilds both sides from the segments', () => {
    const current = 'one two three four five six'
    const proposed = 'one 2 three five six seven'
    const segs = segments(current, proposed)
    const words = (types: string[]) => segs.filter(s => types.includes(s.type)).map(s => s.text).join('').split(/\s+/).filter(Boolean)
    expect(words(['equal', 'removed'])).toEqual(current.split(' '))
    expect(words(['equal', 'added'])).toEqual(proposed.split(' '))
  })

  it('compares up to 3000 words on each side', () => {
    expect(WORD_DIFF_MAX_WORDS).toBe(3000)
    const words = Array.from({ length: 3000 }, (_, i) => `w${i}`)
    const diff = wordDiff(words.join(' '), [...words.slice(0, 1500), 'changed', ...words.slice(1501)].join(' '))
    expect(diff.tooLong).toBe(false)
    if (!diff.tooLong) expect(diff.segments.filter(s => s.type !== 'equal').map(s => s.type)).toEqual(['removed', 'added'])
  })

  it('returns the too-long marker over 3000 words on the current side', () => {
    const long = Array.from({ length: 3001 }, (_, i) => `w${i}`).join(' ')
    expect(wordDiff(long, 'short')).toEqual({ tooLong: true })
  })

  it('returns the too-long marker over 3000 words on the proposed side', () => {
    const long = Array.from({ length: 3001 }, (_, i) => `w${i}`).join(' ')
    expect(wordDiff('short', long)).toEqual({ tooLong: true })
  })
})
