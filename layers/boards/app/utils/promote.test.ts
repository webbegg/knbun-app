import { describe, expect, it } from 'vitest'
import type { Card, CardOf } from '#layers/boards/shared/card'
import { DEFAULT_SIZE, newCard, newLine } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import { DOC_TITLE_MAX } from '#layers/docs/shared/domain'
import { canPromote, promoteOps, promoteOutcome, promoteTitle } from './promote'

// Phase 2 S9, D13: "Promote to document" on a note.

const board = 'b' as CardId
const stored = <T extends Card>(card: Omit<T, 'rev' | 'createdAt' | 'updatedAt' | 'deletedAt'>, rev = 3): T =>
  ({ ...card, rev, createdAt: 0, updatedAt: 0, deletedAt: null }) as unknown as T
const note = stored<CardOf<'note'>>({
  ...newCard('note', { boardId: board, z: 7, content: { doc: { type: 'doc' }, markdown: '# Login plan\n\nSteps', text: 'Login plan\nSteps' } }),
  x: 40, y: 80, w: 300, color: '#ef4444'
})

describe('promoteTitle (S9)', () => {
  it('is the note\'s first non-empty line', () => {
    expect(promoteTitle('\n  \n  Login plan  \nSteps')).toBe('Login plan')
  })

  it('is cut to the documents\' title limit', () => {
    expect(promoteTitle('x'.repeat(300))).toHaveLength(DOC_TITLE_MAX)
  })

  it('is "Untitled note" when the note is empty', () => {
    expect(promoteTitle('  \n ')).toBe('Untitled note')
  })
})

describe('promoteOps (S9, D13)', () => {
  it('creates a ref to the document where the note is and trashes the note at its confirmed rev', () => {
    const { ref, ops } = promoteOps(note, 'doc-1', [note])
    expect(ref).toMatchObject({ type: 'ref', boardId: board, columnId: null, order: note.order, x: 40, y: 80, w: 300, h: DEFAULT_SIZE.ref.h, z: 7, color: '#ef4444', content: { kind: 'doc', targetId: 'doc-1' } })
    expect(ref.id).not.toBe(note.id)
    expect(ops).toEqual([{ _tag: 'create', card: ref }, { _tag: 'delete', id: note.id, rev: 3 }])
  })

  it('keeps a note in a column in its place: same column and order key', () => {
    const inColumn = stored<CardOf<'note'>>({ ...note, id: 'n2' as CardId, columnId: 'col' as CardId, order: 'a5' })
    expect(promoteOps(inColumn, 'doc-1', [inColumn]).ref).toMatchObject({ columnId: 'col', order: 'a5' })
  })

  it('moves the note\'s lines onto the ref, so they stay', () => {
    const other = stored<CardOf<'todo'>>(newCard('todo', { boardId: board }))
    const line = stored<CardOf<'line'>>(newLine(board, { _tag: 'card', id: note.id }, { _tag: 'card', id: other.id }), 2)
    const { ref, ops } = promoteOps(note, 'doc-1', [note, other, line])
    expect(ops).toContainEqual({ _tag: 'update', id: line.id, rev: 2, set: { content: { ...line.content, from: { _tag: 'card', id: ref.id } } } })
    expect(ops.at(-1)).toEqual({ _tag: 'delete', id: note.id, rev: 3 })
  })
})

describe('canPromote (S9)', () => {
  it('is offered online with nothing waiting to be saved and the note not being edited', () => {
    expect(canPromote({ offline: false, pending: false, editing: false })).toBe(true)
    expect(canPromote({ offline: true, pending: false, editing: false })).toBe(false)
    expect(canPromote({ offline: false, pending: true, editing: false })).toBe(false)
    expect(canPromote({ offline: false, pending: false, editing: true })).toBe(false)
  })
})

describe('promoteOutcome (S9)', () => {
  it('is done when the ref is on the board and the note gone', () => {
    const { ref } = promoteOps(note, 'doc-1', [note])
    expect(promoteOutcome([stored(ref, 1)], note.id, ref.id, 'acme', 'doc-1')).toEqual({ done: true })
  })

  it('keeps the note and links the document when the batch was refused', () => {
    const { ref } = promoteOps(note, 'doc-1', [note])
    expect(promoteOutcome([note], note.id, ref.id, 'acme', 'doc-1')).toEqual({ done: false, noteKept: true, documentTo: '/acme/doc/doc-1' })
  })
})
