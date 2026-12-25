import { describe, expect, it } from 'vitest'
import type { Card, CardOf } from './card'
import { DEFAULT_CONTENT } from './defaults'
import type { CardId } from './ids'
import { keyBetween } from './order'
import type { ResolvedRef } from './refs'
import { boardMarkdown, BOARD_MARKDOWN_MAX } from './board-markdown'

// Phase 2 S4, D6: what read_board shows of a board.

const BOARD = 'b0' as CardId
let n = 0
const card = <T extends Card['type']>(type: T, over: Partial<CardOf<T>> = {}): CardOf<T> => ({
  id: `c${++n}` as CardId,
  type,
  boardId: BOARD,
  columnId: null,
  order: '',
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  z: 0,
  color: null,
  content: DEFAULT_CONTENT[type],
  rev: 1,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  ...over
} as CardOf<T>)
const note = (markdown: string, over: Partial<CardOf<'note'>> = {}) =>
  card('note', { content: { doc: {}, markdown, text: markdown.replace(/[*#]/g, '') }, ...over })
const board = card('board', { id: BOARD, boardId: 'root' as CardId, content: { title: 'Launch plan', icon: null } })
const root = card('board', { id: 'root' as CardId, boardId: null, content: { title: 'Launch', icon: null } })

const render = (cards: Card[], refs: ResolvedRef[] = [], max?: number, wrap?: (text: string) => string) =>
  boardMarkdown({ board, path: [root, board], cards }, refs, max, wrap)

describe('boardMarkdown (S4, D6)', () => {
  it('starts with the board, its id and its path', () => {
    expect(render([]).split('\n').slice(0, 2)).toEqual(['# Launch plan (board id: b0)', 'Path: Launch / Launch plan'])
  })

  it('reads columns left to right with their cards by order, then the rest top to bottom, left to right', () => {
    const k1 = keyBetween(null, null)
    const k2 = keyBetween(k1, null)
    const right = card('column', { x: 500, content: { title: 'Later', collapsed: false } })
    const left = card('column', { x: 0, content: { title: 'Now', collapsed: false } })
    const cards = [
      note('low', { x: 0, y: 900 }),
      note('second in Now', { columnId: left.id, order: k2 }),
      right,
      note('top right', { x: 800, y: 0 }),
      note('first in Now', { columnId: left.id, order: k1 }),
      left,
      note('top left', { x: 100, y: 0 })
    ]
    const text = render(cards)
    const at = (s: string) => text.indexOf(s)
    expect(at('## Column: Now')).toBeLessThan(at('first in Now'))
    expect(at('first in Now')).toBeLessThan(at('second in Now'))
    expect(at('second in Now')).toBeLessThan(at('## Column: Later'))
    expect(at('## Column: Later')).toBeLessThan(at('top left'))
    expect(at('top left')).toBeLessThan(at('top right'))
    expect(at('top right')).toBeLessThan(at('low'))
  })

  it('shows notes as Markdown, to-dos as checklists, nested boards with their id and refs resolved', () => {
    const text = render([
      note('# Goals\n\n**Ship** it'),
      card('todo', { content: { title: 'Chores', items: [{ id: 'a', text: 'feed', done: true }, { id: 'b', text: 'walk', done: false }] } }),
      card('board', { id: 'nested' as CardId, content: { title: 'Research', icon: null } }),
      card('ref', { content: { kind: 'issue', targetId: 'i1' } }),
      card('ref', { content: { kind: 'doc', targetId: 'd1' } }),
      card('ref', { content: { kind: 'idea', targetId: 'gone' } })
    ], [
      { kind: 'issue', targetId: 'i1', found: true, label: 'ENG-12 Fix login', detail: 'Todo' },
      { kind: 'doc', targetId: 'd1', found: true, label: 'Login spec', detail: 'spec' },
      { kind: 'idea', targetId: 'gone', found: false }
    ])
    expect(text).toContain('# Goals\n\n**Ship** it')
    expect(text).toContain('To-do: Chores')
    expect(text).toContain('- [x] feed\n- [ ] walk')
    expect(text).toContain('[board] Research (board id: nested; read it with read_board)')
    expect(text).toContain('[issue ENG-12] Fix login (Todo; issue id: i1)')
    expect(text).toContain('[doc] Login spec (spec; doc id: d1)')
    expect(text).toContain('[idea] Not available')
  })

  it('lists lines as A → B (label), naming each end', () => {
    const a = note('Login flow\nmore text')
    const b = card('ref', { content: { kind: 'issue', targetId: 'i1' } })
    const empty = card('todo')
    const text = render([
      a,
      b,
      empty,
      card('line', { content: { ...DEFAULT_CONTENT.line, from: { _tag: 'card', id: a.id }, to: { _tag: 'card', id: b.id }, label: 'blocks' } }),
      card('line', { content: { ...DEFAULT_CONTENT.line, from: { _tag: 'card', id: empty.id }, to: { _tag: 'point', x: 1, y: 1 }, arrowEnd: false, label: '' } }),
      card('line', { content: { ...DEFAULT_CONTENT.line, from: { _tag: 'card', id: 'elsewhere' as CardId }, to: { _tag: 'card', id: a.id }, arrowStart: true } })
    ], [{ kind: 'issue', targetId: 'i1', found: true, label: 'ENG-12 Fix login', detail: 'Todo' }])
    expect(text).toContain('## Lines')
    expect(text).toContain('- Login flow → ENG-12 Fix login (blocks)')
    expect(text).toContain('- (untitled todo) — (point)')
    expect(text).toContain('- (card not on this board) ↔ Login flow')
  })

  it('keeps the wrapped answer within the limit when the wrapper grows with the text, naming the outer limit (review round 2)', () => {
    const wrap = (s: string) => `[${s.replace(/</g, '<<')}]`
    const cards = Array.from({ length: 40 }, (_, i) => note(`${i} ${'<'.repeat(300)}`, { y: i }))
    const text = render(cards, [], 5000, wrap)
    expect(text.length).toBeLessThanOrEqual(5000)
    expect(text.startsWith('[# Launch plan')).toBe(true)
    expect(text).toContain('Board cut at 5000 characters')
  })

  it('cuts a card too long to fit inside itself, so the board never reads as empty (review R3-001)', () => {
    const text = render([note(`Start ${'x'.repeat(40_000)}`, { y: 0 }), note('After', { y: 10 })], [], 5000)
    expect(text.length).toBeLessThanOrEqual(5000)
    expect(text).toContain('Start xxx')
    expect(text).toContain('card cut')
    expect(text).toContain('Board cut at 5000 characters: 1 more cards')
    expect(text).not.toContain('After')
  })

  it('cuts a long board at a line, under the limit, and says how to read the rest', () => {
    const cards = Array.from({ length: 400 }, (_, i) => note(`note ${i} ${'x'.repeat(200)}`, { y: i }))
    const text = render(cards)
    expect(text.length).toBeLessThanOrEqual(BOARD_MARKDOWN_MAX)
    expect(text).toMatch(/\n… Board cut at \d+ characters: \d+ more cards\. Use search_cards to find the rest\.$/)
    expect(render(cards, [], 2000).length).toBeLessThanOrEqual(2000)
  })
})
