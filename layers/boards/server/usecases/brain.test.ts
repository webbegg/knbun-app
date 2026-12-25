import { beforeEach, describe, expect, it } from 'vitest'
import type { BoardsChange } from '#layers/core/shared/realtime'
import type { CardId } from '../../shared/ids'
import { boardsWorld } from './fixture'
import type { BoardsWorld } from './fixture'
import { REF, seedRefTargets } from './ref-fixture'
import { ideas } from '#layers/ideas/server/db/schema'
import { NOTE_TEXT_MAX } from '../../shared/limits'
import { REF_TARGETS_MAX } from '../../shared/refs'
import { newCard } from '../../shared/defaults'
import { addCard, boardBacklinks, readBoard, resolveRefs, searchBoardCards } from './testing'

// Phase 2 S4, S5, S7: what agents read from boards and add to them.

let w: BoardsWorld
let top: CardId
let events: Array<Omit<BoardsChange, 'scope'>>

beforeEach(async () => {
  events = []
  w = await boardsWorld({ boardsEvents: (_, change) => events.push(change) })
  await seedRefTargets(w.db, w.acme.id, w.evil.id)
  top = await w.board('mia', { title: 'Launch' })
})

const note = (text: string) => ({ doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, markdown: text, text })

describe('searchBoardCards (S4)', () => {
  it('answers each hit with its board\'s title and a snippet', async () => {
    const n = await w.make(top, 'note', { content: note(`${'a'.repeat(300)} zebra ${'b'.repeat(300)}`) })
    const [hit] = await searchBoardCards(w.deps, 'mia', 'acme', 'zebra')
    expect(hit).toMatchObject({ id: n.id, type: 'note', boardId: top, boardTitle: 'Launch' })
    expect(hit!.snippet).toContain('zebra')
    expect(hit!.snippet.length).toBeLessThanOrEqual(200)
  })

  it('a top-level board is its own board', async () => {
    expect(await searchBoardCards(w.deps, 'mia', 'acme', 'launch')).toMatchObject([{ id: top, boardId: top, boardTitle: 'Launch' }])
  })

  it('takes 2 to 100 characters, members only', async () => {
    await expect(searchBoardCards(w.deps, 'mia', 'acme', 'z')).rejects.toMatchObject({ _tag: 'Invalid' })
    await expect(searchBoardCards(w.deps, 'mia', 'acme', 'z'.repeat(101))).rejects.toMatchObject({ _tag: 'Invalid' })
    await expect(searchBoardCards(w.deps, 'eve', 'acme', 'zebra')).rejects.toMatchObject({ _tag: 'NotFound' })
  })
})

describe('readBoard (S4, D16)', () => {
  it('is the board as Markdown, with refs as the reader sees them', async () => {
    await w.make(top, 'note', { content: note('Hello') })
    await w.make(top, 'ref', { content: { kind: 'issue', targetId: REF.issue } })

    const mia = await readBoard(w.deps, 'mia', 'acme', top)
    expect(mia).toContain('# Launch')
    expect(mia).toContain('Hello')
    expect(mia).toContain('[issue ENG-1] Fix login')
    expect(await readBoard(w.deps, 'zed', 'acme', top)).toContain('[issue] Not available')
  })

  it('resolves any number of refs in bounded lookups: resolveRefs takes at most REF_TARGETS_MAX (review R4-001)', async () => {
    const many = Array.from({ length: REF_TARGETS_MAX + 1 }, (_, i) => ({ id: `idea-${i}`, workspaceId: w.acme.id, clientKey: `m${i}`, title: `Idea number ${i}`, note: '' }))
    await w.db.insert(ideas).values(many)
    await expect(resolveRefs(w.deps, 'mia', 'acme', many.map(i => ({ kind: 'idea' as const, targetId: i.id })))).rejects.toMatchObject({ _tag: 'Invalid' })

    // Every idea once, the first twice: one target, one lookup.
    const refs = [...many, many[0]!].map(i => ({ _tag: 'create' as const, card: newCard('ref', { boardId: top, content: { kind: 'idea', targetId: i.id } }) }))
    await w.ops('mia', 'acme', refs)
    const text = await readBoard(w.deps, 'mia', 'acme', top)
    expect(text).toContain('Idea number 0')
    expect(text).toContain(`Idea number ${REF_TARGETS_MAX}`)
    expect(text).not.toContain('Not available')
  })

  it('answers another workspace\'s board as not found', async () => {
    const theirs = await w.board('eve', {}, 'evil')
    await expect(readBoard(w.deps, 'mia', 'acme', theirs)).rejects.toMatchObject({ _tag: 'BoardNotFound' })
  })
})

describe('boardBacklinks (S7)', () => {
  it('lists the boards with a live ref to the item', async () => {
    await w.make(top, 'ref', { content: { kind: 'issue', targetId: REF.issue } })
    expect(await boardBacklinks(w.deps, 'mia', 'acme', 'issue', REF.issue)).toEqual([{ id: top, title: 'Launch' }])
  })
})

describe('addCard (S5, D8, D9)', () => {
  it('adds a note from Markdown, with its document and projections, as the actor, announced', async () => {
    const id = await addCard(w.deps, 'ana', 'acme', { boardId: top, note: '# Findings\n\n- one\n- **two**' })
    const card = await w.get(id)
    expect(card).toMatchObject({ type: 'note', boardId: top, columnId: null })
    expect(card.content).toMatchObject({ markdown: expect.stringContaining('**two**'), text: expect.stringContaining('Findings') })
    expect((card.content as { doc: { type: string } }).doc.type).toBe('doc')
    expect((await w.stored(id))?.createdBy).toBe('ana')
    expect(events).toContainEqual({ boardIds: [top] })
  })

  it('refuses a note over the limit, and Markdown far over it before parsing (review R3-002)', async () => {
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: top, note: 'x'.repeat(NOTE_TEXT_MAX + 1) })).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: top, note: 'x'.repeat(2 * NOTE_TEXT_MAX + 1) })).rejects.toMatchObject({ _tag: 'Invalid', message: expect.stringContaining('at most') })
  })

  it('adds a ref, checked like any ref', async () => {
    const id = await addCard(w.deps, 'mia', 'acme', { boardId: top, ref: { kind: 'doc', targetId: REF.doc } })
    expect((await w.get(id)).content).toEqual({ kind: 'doc', targetId: REF.doc })
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: top, ref: { kind: 'issue', targetId: REF.otherTeamIssue } })).rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('places a card right of the board\'s canvas cards (lines and column children left out), at the top', async () => {
    const first = await w.make(top, 'note', { x: 100, y: 50 })
    const wide = await w.make(top, 'column', { x: 400, y: 300 })
    await w.make(top, 'line', { x: 5000, y: -900 })
    await w.make(top, 'note', { columnId: wide.id, x: 9000, y: -9000 })

    const id = await addCard(w.deps, 'mia', 'acme', { boardId: top, note: 'next' })
    const card = await w.get(id)
    expect(card.x).toBe(wide.x + wide.w + 40)
    expect(card.y).toBe(Math.min(first.y, wide.y))
  })

  it('places the first card of an empty board at 0, 0', async () => {
    const id = await addCard(w.deps, 'mia', 'acme', { boardId: top, note: 'first' })
    expect(await w.get(id)).toMatchObject({ x: 0, y: 0 })
  })

  it('appends to a column, and refuses a column of another board', async () => {
    const col = await w.make(top, 'column')
    const first = await addCard(w.deps, 'mia', 'acme', { boardId: top, columnId: col.id, note: 'one' })
    const second = await addCard(w.deps, 'mia', 'acme', { boardId: top, columnId: col.id, note: 'two' })
    expect((await w.get(first)).columnId).toBe(col.id)
    expect((await w.get(second)).order > (await w.get(first)).order).toBe(true)

    const other = await w.board('mia')
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: other, columnId: col.id, note: 'x' })).rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('needs exactly one of a note or a ref, and a board of the workspace', async () => {
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: top })).rejects.toMatchObject({ _tag: 'Invalid' })
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: top, note: 'x', ref: { kind: 'doc', targetId: REF.doc } })).rejects.toMatchObject({ _tag: 'Invalid' })
    const theirs = await w.board('eve', {}, 'evil')
    await expect(addCard(w.deps, 'mia', 'acme', { boardId: theirs, note: 'x' })).rejects.toMatchObject({ _tag: expect.stringMatching(/NotFound$/) })
  })
})
