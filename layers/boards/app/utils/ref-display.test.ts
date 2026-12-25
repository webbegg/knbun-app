import { describe, expect, it } from 'vitest'
import type { Card } from '#layers/boards/shared/card'
import { newCard } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import { refDisplay, refsStaleOn, refTargetsOf } from './ref-display'

// Phase 2 S8, D12: what a ref card shows, where it opens, and when it refetches.

describe('refDisplay (S8)', () => {
  it('shows an issue by its identifier and title, its state as detail, opening the issue', () => {
    expect(refDisplay('acme', { kind: 'issue', targetId: 'i1' }, { kind: 'issue', targetId: 'i1', found: true, label: 'ENG-12 Fix login', detail: 'In Progress' }))
      .toEqual({ icon: 'i-lucide-circle-dot', kindLabel: 'Issue', label: 'ENG-12 Fix login', detail: 'In Progress', to: '/acme/issue/ENG-12', state: 'found' })
  })

  it('shows a document with its kind, opening the document', () => {
    expect(refDisplay('acme', { kind: 'doc', targetId: 'd1' }, { kind: 'doc', targetId: 'd1', found: true, label: 'Login spec', detail: 'spec' }))
      .toMatchObject({ icon: 'i-lucide-file-text', kindLabel: 'Document', label: 'Login spec', detail: 'spec', to: '/acme/doc/d1', state: 'found' })
  })

  it('shows an idea with its state, opening the idea', () => {
    expect(refDisplay('acme', { kind: 'idea', targetId: 'x1' }, { kind: 'idea', targetId: 'x1', found: true, label: 'Passkeys', detail: 'new' }))
      .toMatchObject({ icon: 'i-lucide-lightbulb', kindLabel: 'Idea', label: 'Passkeys', detail: 'new', to: '/acme/ideas/x1', state: 'found' })
  })

  it('shows a missing target as not available, opening nothing', () => {
    expect(refDisplay('acme', { kind: 'doc', targetId: 'd1' }, { kind: 'doc', targetId: 'd1', found: false }))
      .toMatchObject({ kindLabel: 'Document', label: 'Not available', detail: null, to: null, state: 'missing' })
  })

  it('is loading until the target is resolved', () => {
    expect(refDisplay('acme', { kind: 'issue', targetId: 'i1' }, undefined)).toMatchObject({ kindLabel: 'Issue', label: 'Issue', to: null, state: 'loading' })
  })
})

describe('refTargetsOf (S8, D12)', () => {
  it('lists each ref target once, sorted, so the query key is stable', () => {
    const board = 'b' as CardId
    const cards: Card[] = [
      { ...newCard('ref', { boardId: board, content: { kind: 'issue', targetId: 'i2' } }), rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null },
      { ...newCard('note', { boardId: board }), rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null },
      { ...newCard('ref', { boardId: board, content: { kind: 'doc', targetId: 'd1' } }), rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null },
      { ...newCard('ref', { boardId: board, content: { kind: 'issue', targetId: 'i2' } }), rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null }
    ] as Card[]
    expect(refTargetsOf(cards)).toEqual([{ kind: 'doc', targetId: 'd1' }, { kind: 'issue', targetId: 'i2' }])
  })
})

describe('refsStaleOn (D12)', () => {
  it('refetches resolved refs on issue, docs and ideas changes only', () => {
    expect(refsStaleOn('issue')).toBe(true)
    expect(refsStaleOn('docs')).toBe(true)
    expect(refsStaleOn('ideas')).toBe(true)
    expect(refsStaleOn('boards')).toBe(false)
    expect(refsStaleOn('sessions')).toBe(false)
  })
})
