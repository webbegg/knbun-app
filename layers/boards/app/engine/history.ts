import type { Card } from '#layers/boards/shared/card'
import type { CardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'

export interface HistoryEntry {
  readonly forward: ReadonlyArray<Op>
  readonly inverse: ReadonlyArray<Op>
}

/**
 * The ops that undo `ops`, computed from the cards as they are *before* `ops` apply.
 * Revs are placeholders (the sync layer stamps real revs when it sends).
 */
export const inverseOf = (before: ReadonlyMap<CardId, Card>, ops: ReadonlyArray<Op>): Array<Op> => {
  const state = new Map(before)
  const inverse: Array<Op> = []
  for (const op of ops) {
    switch (op._tag) {
      case 'create':
        inverse.push({ _tag: 'delete', id: op.card.id, rev: 0 })
        break
      case 'update': {
        const card = state.get(op.id)
        if (!card) break
        const prev: Record<string, unknown> = {}
        for (const key of Object.keys(op.set) as Array<keyof typeof op.set>) {
          prev[key] = key === 'content'
            ? (card.type === 'note' ? { doc: card.content.doc } : card.content)
            : card[key]
        }
        inverse.push({ _tag: 'update', id: op.id, rev: 0, set: prev })
        state.set(op.id, { ...card, ...op.set } as Card)
        break
      }
      case 'move': {
        const card = state.get(op.id)
        if (!card || card.boardId === null) break
        inverse.push({
          _tag: 'move',
          id: op.id,
          rev: 0,
          to: { boardId: card.boardId, columnId: card.columnId, ...(card.columnId ? { order: card.order } : {}), x: card.x, y: card.y }
        })
        break
      }
      case 'delete':
        inverse.push({ _tag: 'restore', id: op.id, rev: 0 })
        break
      case 'restore':
        inverse.push({ _tag: 'delete', id: op.id, rev: 0 })
        break
    }
  }
  return inverse.reverse()
}

/** Undo/redo over op batches. Pushing a new entry clears the redo stack. */
export class History {
  private undoStack: Array<HistoryEntry> = []
  private redoStack: Array<HistoryEntry> = []

  constructor(private readonly limit = 200) {}

  get canUndo() {
    return this.undoStack.length > 0
  }

  get canRedo() {
    return this.redoStack.length > 0
  }

  push(entry: HistoryEntry) {
    if (entry.forward.length === 0) return
    this.undoStack.push(entry)
    if (this.undoStack.length > this.limit) this.undoStack.shift()
    this.redoStack = []
  }

  /** The ops to apply to undo the last entry, or null. */
  undo(): ReadonlyArray<Op> | null {
    const entry = this.undoStack.pop()
    if (!entry) return null
    this.redoStack.push(entry)
    return entry.inverse
  }

  /** The ops to apply to redo the last undone entry, or null. */
  redo(): ReadonlyArray<Op> | null {
    const entry = this.redoStack.pop()
    if (!entry) return null
    this.undoStack.push(entry)
    return entry.forward
  }

  clear() {
    this.undoStack = []
    this.redoStack = []
  }
}
