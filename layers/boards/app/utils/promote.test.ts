import { describe, expect, it } from 'vitest'
import type { Card, CardOf } from '#layers/boards/shared/card'
import { DEFAULT_SIZE, newCard, newLine } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import { DOC_TITLE_MAX } from '#layers/docs/shared/domain'
import { canPromote, promoteOps, promoteOutcome, promoteTitle, runPromote } from './promote'
import type { PromotePorts } from './promote'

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
    expect(promoteOutcome([stored(ref, 1)], note.id, ref.id, 'acme', 'doc-1', false)).toEqual({ done: true })
  })

  it('is waiting, not refused, while the batch is still queued (offline after the flush) (review R3-002)', () => {
    const { ref } = promoteOps(note, 'doc-1', [note])
    expect(promoteOutcome([stored(ref, 1)], note.id, ref.id, 'acme', 'doc-1', true)).toEqual({ done: false, waiting: true, documentTo: '/acme/doc/doc-1' })
  })

  it('keeps the note and links the document when the batch was refused', () => {
    const { ref } = promoteOps(note, 'doc-1', [note])
    expect(promoteOutcome([note], note.id, ref.id, 'acme', 'doc-1', false)).toEqual({ done: false, noteKept: true, documentTo: '/acme/doc/doc-1' })
  })
})

describe('runPromote (S9, D13, review R3-005)', () => {
  const world = (over: Partial<PromotePorts> = {}) => {
    let cards: Card[] = [note]
    const calls: string[] = []
    const ports: PromotePorts = {
      slug: 'acme',
      projectId: 'p1',
      offered: () => true,
      createDoc: async (input) => {
        calls.push(`create ${input.title} ${input.kind} ${input.projectId}`)
        return { id: 'doc-1' }
      },
      cards: () => cards,
      apply: (ops) => {
        calls.push(`apply ${ops.map(o => o._tag).join(',')}`)
        const removed = new Set(ops.flatMap(o => (o._tag === 'delete' ? [o.id] : [])))
        cards = [...cards.filter(c => !removed.has(c.id)), ...ops.flatMap(o => (o._tag === 'create' ? [stored(o.card as Card, 1)] : []))]
      },
      flush: async () => {
        calls.push('flush')
      },
      pending: () => false,
      ...over
    }
    return { ports, calls, setCards: (next: Card[]) => (cards = next) }
  }

  it('creates the document in the board\'s project with the note\'s Markdown, then replaces the note in one batch', async () => {
    const { ports, calls } = world()
    const result = await runPromote(ports, note)
    expect(calls).toEqual(['create Login plan note p1', 'apply create,delete', 'flush'])
    expect(result).toMatchObject({ kind: 'done', documentTo: '/acme/doc/doc-1' })
  })

  it('does nothing when not offered', async () => {
    const { ports, calls } = world({ offered: () => false })
    expect(await runPromote(ports, note)).toEqual({ kind: 'notOffered' })
    expect(calls).toEqual([])
  })

  it('reports a document the server refused, touching no card', async () => {
    const refused = Object.assign(new Error('x'), { data: { statusMessage: 'Too long' } })
    const { ports, calls } = world({ createDoc: () => Promise.reject(refused) })
    expect(await runPromote(ports, note)).toEqual({ kind: 'createFailed', message: 'Too long' })
    expect(calls).toEqual([])
  })

  it('keeps the document when the note went away meanwhile', async () => {
    const w = world()
    const ports = { ...w.ports, createDoc: async () => {
      w.setCards([])
      return { id: 'doc-1' }
    } }
    expect(await runPromote(ports, note)).toEqual({ kind: 'noteGone', documentTo: '/acme/doc/doc-1' })
  })

  it('says the note was kept when the board refused the batch', async () => {
    const w = world()
    const ports = { ...w.ports, flush: async () => {
      w.setCards([note])
    } }
    expect(await runPromote(ports, note)).toMatchObject({ kind: 'noteKept', documentTo: '/acme/doc/doc-1' })
  })

  it('says the note was kept when the batch was refused while another change waits to be saved (review R3-006)', async () => {
    const w = world({ pending: () => true })
    const ports = { ...w.ports, flush: async () => {
      w.setCards([note])
    } }
    expect(await runPromote(ports, note)).toMatchObject({ kind: 'noteKept' })
  })

  it('says it is waiting when the batch is still queued after the flush', async () => {
    const { ports } = world({ pending: () => true })
    expect(await runPromote(ports, note)).toMatchObject({ kind: 'waiting', documentTo: '/acme/doc/doc-1' })
  })

  it('makes a workspace-level document for a board outside any project', async () => {
    const { ports, calls } = world({ projectId: null })
    await runPromote(ports, note)
    expect(calls[0]).toBe('create Login plan note null')
  })
})
