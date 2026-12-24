import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError } from '#layers/core/app/utils/api-client'
import type { Card, CardOf, NewCard } from '#layers/boards/shared/card'
import { newCard, newLine } from '#layers/boards/shared/defaults'
import type { BoardView } from '#layers/boards/shared/domain'
import { type CardId, makeCardId } from '#layers/boards/shared/ids'
import { applyOpsLocal } from '#layers/boards/shared/local'
import type { Op, OpsResult } from '#layers/boards/shared/ops'
import { BoardSync, basedOn, type SyncHooks, type SyncTransport } from './sync'
import { failureOf, isTransient, revisionConflictIds } from './sync-errors'

// --- the wire: what the api client rejects with (D22) -------------------------------------

/** An HTTP failure as `makeApiClient` rejects: `statusCode` on the error, the body in `data`. */
const httpError = (statusCode: number, code: string, detail: Record<string, unknown> = {}) =>
  new ApiError(statusCode, code, { statusCode, statusMessage: code, data: { code, ...detail } })
const notFound = () => httpError(404, 'not_found')
const idConflict = () => httpError(409, 'conflict', { reason: 'id_conflict' })
const revisionConflict = (ids: ReadonlyArray<string>) => httpError(409, 'conflict', { reason: 'revision_conflict', ids })
/** No response at all: `fetch` rejects with a TypeError, so there is no HTTP status. */
const networkError = () => new TypeError('Failed to fetch')

// --- a server over the shared `applyOpsLocal`, with revs, batch ids and the D22 failures ---

const noteText = (doc: unknown): string =>
  ((doc as { content?: Array<{ content?: Array<{ text?: string }> }> } | null)?.content ?? [])
    .map(block => (block.content ?? []).map(t => t.text ?? '').join(''))
    .join('\n')

const makeServer = () => {
  const topLevel = {
    ...newCard('board', { boardId: makeCardId() }),
    boardId: null,
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null
  } as CardOf<'board'>
  let cards = new Map<CardId, Card>([[topLevel.id, topLevel]])
  const revs = new Map<CardId, number>([[topLevel.id, 1]])
  const batches = new Map<string, OpsResult>()
  let batchesApplied = 0

  const apply = (ops: ReadonlyArray<Op>, batchId?: string): OpsResult => {
    const replay = batchId === undefined ? undefined : batches.get(batchId)
    if (replay) {
      return replay
    }
    const created = new Set<string>()
    const stale: Array<string> = []
    for (const op of ops) {
      if (op._tag === 'create') {
        if (revs.has(op.card.id as CardId)) {
          throw idConflict()
        }
        if (!cards.has(op.card.boardId as CardId) && !created.has(op.card.boardId)) {
          throw notFound()
        }
        created.add(op.card.id)
        continue
      }
      const card = cards.get(op.id)
      if (!card) {
        throw notFound()
      }
      if (!created.has(op.id) && card.rev !== op.rev) {
        stale.push(op.id)
      }
    }
    if (stale.length > 0) {
      throw revisionConflict(stale)
    }
    const next = applyOpsLocal(cards, ops)
    const touched = new Set<CardId>(ops.map(op => (op._tag === 'create' ? op.card.id as CardId : op.id)))
    // a line follows its cards: trashing a card trashes the lines attached to it
    for (const op of ops) {
      if (op._tag !== 'delete') {
        continue
      }
      for (const card of [...next.values()]) {
        if (card.type === 'line' && [card.content.from, card.content.to].some(end => end._tag === 'card' && end.id === op.id)) {
          next.delete(card.id)
          touched.add(card.id)
        }
      }
    }
    for (const id of touched) {
      revs.set(id, (revs.get(id) ?? 0) + 1)
      const card = next.get(id)
      if (card) {
        const content = card.type === 'note' ? { ...card.content, markdown: noteText(card.content.doc), text: noteText(card.content.doc) } : card.content
        next.set(id, { ...card, content, rev: revs.get(id)! } as Card)
      }
    }
    cards = next
    const result = { results: [...touched].map(id => ({ id, rev: revs.get(id)! })) }
    if (batchId !== undefined) {
      batches.set(batchId, result)
    }
    batchesApplied++
    return result
  }

  const view = (id: string): BoardView => {
    const board = cards.get(id as CardId)
    if (!board || board.type !== 'board') {
      throw notFound()
    }
    const path: Array<CardOf<'board'>> = [board]
    for (let up = board.boardId && cards.get(board.boardId); up && up.type === 'board'; up = up.boardId && cards.get(up.boardId)) {
      path.unshift(up)
    }
    return { board, path, projectId: null, cards: [...cards.values()].filter(c => c.boardId === id) }
  }

  const transport: SyncTransport = {
    getBoard: async id => view(id),
    applyOps: async (ops, batchId) => apply(ops, batchId)
  }
  return {
    topLevel,
    transport,
    apply,
    view,
    cardOnServer: (id: string) => cards.get(id as CardId)!,
    batchesApplied: () => batchesApplied
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const idOf = (op: Op) => (op._tag === 'create' ? op.card.id : op.id)
const textDoc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const noteContent = (text: string) => ({ doc: textDoc(text), markdown: text, text })

describe('board sync (D9/D20)', () => {
  let server: ReturnType<typeof makeServer>
  let top: CardId
  beforeEach(() => {
    server = makeServer()
    top = server.topLevel.id
  })

  const note = (extra: Partial<Parameters<typeof newCard<'note'>>[1]> = {}) => newCard('note', { boardId: top, ...extra })
  const seed = (...cards: Array<NewCard>) =>
    server.apply(cards.map(card => ({ _tag: 'create' as const, card })))
  const newSync = (transport: SyncTransport = server.transport, hooks: SyncHooks = {}, retry = { baseMs: 5, maxMs: 10 }) =>
    new BoardSync(transport, top, hooks, 0, retry)

  it('creates optimistically and confirms revs', async () => {
    const sync = newSync()
    await sync.load()
    const created = note()
    sync.apply([{ _tag: 'create', card: created }])
    expect(sync.cards.map(c => c.id)).toContain(created.id)
    await sync.flush()
    expect(sync.rev(created.id)).toBe(1)
    expect(server.cardOnServer(created.id).rev).toBe(1)
  })

  it('exposes the board, its breadcrumb and the cards it loaded', async () => {
    const inner = newCard('board', { boardId: top })
    const deep = newCard('note', { boardId: inner.id })
    seed(inner, deep)
    const states: Array<number> = []
    const sync = new BoardSync(server.transport, inner.id, { onChange: s => states.push(s.cards.size) })
    await sync.load()
    expect(sync.snapshot.board?.id).toBe(inner.id)
    expect(sync.snapshot.path.map(b => b.id)).toEqual([top, inner.id])
    expect(sync.cards.map(c => c.id)).toEqual([deep.id])
    expect(states.length).toBeGreaterThan(0)
  })

  it('cards the server changed on its own (a line following its card) are refetched, not left stale', async () => {
    const a = note()
    const b = note({ x: 600 })
    const line = newLine(top, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id })
    seed(a, b, line)
    const sync = newSync()
    await sync.load()
    // trashing a card without its line: the server trashes the line too
    sync.apply([{ _tag: 'delete', id: a.id, rev: -1 }])
    await sync.flush()
    await sync.whenIdle()
    // the board view has no trashed cards: the refetched line is gone from it
    expect(sync.cards.find(c => c.id === line.id)).toBeUndefined()
    expect(sync.rev(line.id)).toBe(2)
  })

  it('two consecutive batches on the same card both succeed; the second carries the first rev', async () => {
    const sync = newSync()
    await sync.load()
    const created = note()
    sync.apply([{ _tag: 'create', card: created }])
    // queued while the create is in flight: rebased onto the returned rev
    void sync.flush()
    sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 10 } }])
    await sync.whenIdle()
    sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 20 } }])
    await sync.flush()
    expect(server.cardOnServer(created.id)).toMatchObject({ x: 20, rev: 3 })
    expect(sync.rev(created.id)).toBe(3)
  })

  describe('revision conflicts (409 revision_conflict, ids in data.ids)', () => {
    it('refetches, re-applies the non-conflicting ops, drops the conflicting one', async () => {
      const a = note()
      const b = note()
      seed(a, b)
      const dropped: Array<Op> = []
      const sync = newSync(server.transport, { onDrop: ops => dropped.push(...ops) })
      await sync.load()

      // a second client changes card a
      server.apply([{ _tag: 'update', id: a.id, rev: 1, set: { x: 500 } }])

      sync.apply([
        { _tag: 'update', id: a.id, rev: -1, set: { x: 111 } },
        { _tag: 'update', id: b.id, rev: -1, set: { x: 222 } }
      ])
      await sync.flush()

      expect(dropped.map(idOf)).toEqual([a.id])
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 500 })
      expect(server.cardOnServer(b.id)).toMatchObject({ x: 222, rev: 2 })
      expect(sync.cards.find(c => c.id === a.id)).toMatchObject({ x: 500 })
      expect(sync.cards.find(c => c.id === b.id)).toMatchObject({ x: 222 })
    })

    it('ops applied while the refetch is pending wait for it, then go out rebased', async () => {
      const a = note()
      const b = note()
      seed(a, b)
      let gate: (() => void) | null = null
      let refetchStarted: () => void = () => {}
      const started = new Promise<void>(r => (refetchStarted = r))
      let loads = 0
      let sentDuringRefetch = 0
      const transport: SyncTransport = {
        getBoard: async (id) => {
          const view = server.view(id)
          if (loads++ === 0) {
            return view
          }
          refetchStarted()
          await new Promise<void>(r => (gate = r))
          return view
        },
        applyOps: async (ops, batchId) => {
          if (gate) {
            sentDuringRefetch++
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) })
      await sync.load()
      server.apply([{ _tag: 'update', id: a.id, rev: 1, set: { x: 500 } }])

      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 111 } }])
      void sync.flush()
      await started
      sync.apply([{ _tag: 'update', id: b.id, rev: -1, set: { x: 222 } }])
      await sleep(30)
      expect(sync.pending).toBe(true)
      expect(sentDuringRefetch).toBe(0)
      gate!()
      await sync.whenIdle()
      expect(sync.cards.find(c => c.id === b.id)).toMatchObject({ x: 222 })
      sync.apply([{ _tag: 'update', id: b.id, rev: -1, set: { x: 333 } }])
      await sync.flush()

      expect(dropped.map(idOf)).toEqual([a.id])
      expect(server.cardOnServer(b.id)).toMatchObject({ x: 333, rev: 3 })
    })

    it('a 409 revision_conflict that names no card is a plain rejection: dropped once, not retried forever', async () => {
      const created = note()
      seed(created)
      let rejected = false
      const transport: SyncTransport = {
        ...server.transport,
        applyOps: async (ops, batchId) => {
          if (!rejected) {
            rejected = true
            throw httpError(409, 'conflict', { reason: 'revision_conflict' })
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) })
      await sync.load()
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 9 } }])
      await sync.flush()
      expect(dropped.map(idOf)).toEqual([created.id])
      expect(server.cardOnServer(created.id)).toMatchObject({ x: created.x, rev: 1 })
      expect(sync.pending).toBe(false)
    })
  })

  describe('conflict copies (U2): text you typed is never silently thrown away', () => {
    it('a conflicting note edit is kept as a copy next to the card; the other edit stays', async () => {
      const original = { ...note({ x: 100, y: 200 }), content: noteContent('original') }
      seed(original)
      const copies: Array<string> = []
      const sync = newSync(server.transport, { onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      server.apply([{ _tag: 'update', id: original.id, rev: 1, set: { content: noteContent('from the AI') } }])
      // the editor sends only `doc` for notes
      sync.apply([{ _tag: 'update', id: original.id, rev: -1, set: { content: { doc: textDoc('mine') } } }])
      await sync.flush()
      await sync.whenIdle()
      expect(server.cardOnServer(original.id).content).toMatchObject({ text: 'from the AI' })
      expect(copies).toHaveLength(1)
      const copy = server.cardOnServer(copies[0]!)
      expect(copy).toMatchObject({ type: 'note', boardId: top, x: original.x + 24, y: original.y + 24, w: original.w })
      expect(copy.content).toMatchObject({ text: 'mine' })
    })

    it('a conflicting to-do edit whose writing differs is kept as a copy', async () => {
      const todo = newCard('todo', { boardId: top, content: { title: 'Groceries', items: [{ id: 'i1', text: 'milk', done: false }] } })
      seed(todo)
      const copies: Array<string> = []
      const sync = newSync(server.transport, { onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      server.apply([{ _tag: 'update', id: todo.id, rev: 1, set: { content: { title: 'Groceries', items: [{ id: 'i1', text: 'oat milk', done: false }] } } }])
      sync.apply([{ _tag: 'update', id: todo.id, rev: -1, set: { content: { title: 'Groceries', items: [{ id: 'i1', text: 'milk', done: false }, { id: 'i2', text: 'eggs', done: false }] } } }])
      await sync.flush()
      await sync.whenIdle()
      expect(copies).toHaveLength(1)
      expect(server.cardOnServer(todo.id).content).toMatchObject({ items: [{ text: 'oat milk' }] })
      expect(server.cardOnServer(copies[0]!)).toMatchObject({ type: 'todo', content: { items: [{ text: 'milk' }, { text: 'eggs' }] } })
    })

    it('a lost checkbox toggle is reported as dropped, not copied', async () => {
      const todo = newCard('todo', { boardId: top, content: { title: 'T', items: [{ id: 'i1', text: 'milk', done: false }] } })
      seed(todo)
      const copies: Array<string> = []
      const dropped: Array<Op> = []
      const sync = newSync(server.transport, { onConflictCopy: ids => copies.push(...ids), onDrop: ops => dropped.push(...ops) })
      await sync.load()
      server.apply([{ _tag: 'update', id: todo.id, rev: 1, set: { x: 5 } }])
      sync.apply([{ _tag: 'update', id: todo.id, rev: -1, set: { content: { title: 'T', items: [{ id: 'i1', text: 'milk', done: true }] } } }])
      await sync.flush()
      expect(copies).toEqual([])
      expect(dropped.map(idOf)).toEqual([todo.id])
    })

    it('no copy when the conflicting edit is a move, or the text already matches', async () => {
      const created = note()
      seed(created)
      const copies: Array<string> = []
      const sync = newSync(server.transport, { onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      const same = noteContent('same')
      server.apply([{ _tag: 'update', id: created.id, rev: 1, set: { x: 5, content: same } }])
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 9 } }])
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { content: { ...same, markdown: 'stale derived text' } } }])
      await sync.flush()
      expect(copies).toEqual([])
    })
  })

  describe('rejections that are not conflicts', () => {
    it('drops a batch the server rejects (404) after a refetch and keeps the board consistent', async () => {
      const dropped: Array<Op> = []
      const sync = newSync(server.transport, { onDrop: ops => dropped.push(...ops) })
      await sync.load()
      const orphan = newCard('note', { boardId: makeCardId() })
      sync.apply([{ _tag: 'create', card: orphan }])
      expect(sync.cards.some(c => c.id === orphan.id)).toBe(false) // not on this board
      await sync.flush()
      expect(dropped.map(idOf)).toEqual([orphan.id])
      expect(sync.snapshot.board?.id).toBe(top)
      expect(sync.snapshot.cards.has(orphan.id)).toBe(false)
      expect(sync.pending).toBe(false)
      expect(sync.offline).toBe(false)
    })

    it('drops a create whose id is taken (409 id_conflict) without touching the other cards', async () => {
      const taken = note()
      seed(taken)
      const sync = newSync()
      await sync.load()
      const dropped: Array<Op> = []
      sync.setHooks({ onDrop: ops => dropped.push(...ops) })
      sync.apply([{ _tag: 'create', card: { ...note(), id: taken.id } }])
      await sync.flush()
      expect(dropped.map(idOf)).toEqual([taken.id])
      expect(server.cardOnServer(taken.id).rev).toBe(1)
    })

    it('drops a batch rejected as invalid (400) and goes on with what is queued after it', async () => {
      const created = note()
      seed(created)
      let rejected = false
      const transport: SyncTransport = {
        ...server.transport,
        applyOps: async (ops, batchId) => {
          if (!rejected) {
            rejected = true
            throw httpError(400, 'invalid')
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) })
      await sync.load()
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { w: 1 } }])
      void sync.flush()
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 31 } }])
      await sync.whenIdle()
      expect(dropped).toHaveLength(1)
      expect(server.cardOnServer(created.id)).toMatchObject({ x: 31, w: created.w })
    })

    it('settles even when a hook throws', async () => {
      const sync = newSync(server.transport, {
        onDrop: () => {
          throw new Error('boom')
        }
      })
      await sync.load()
      sync.apply([{ _tag: 'create', card: newCard('note', { boardId: makeCardId() }) }])
      const outcome = await Promise.race([sync.flush().then(() => 'idle'), sleep(2000).then(() => 'hung')])
      expect(outcome).toBe('idle')
    })

    it('the offline flag clears when the server answers, even if the answer is that the board is gone', async () => {
      const inner = newCard('board', { boardId: top })
      seed(inner)
      let first = true
      const transport: SyncTransport = {
        ...server.transport,
        applyOps: async (ops, batchId) => {
          if (first) {
            first = false
            throw networkError()
          }
          return server.apply(ops, batchId)
        }
      }
      const sync = new BoardSync(transport, inner.id, {}, 0, { baseMs: 5, maxMs: 10 })
      await sync.load()
      sync.apply([{ _tag: 'create', card: newCard('note', { boardId: inner.id }) }])
      await sleep(1)
      expect(sync.offline).toBe(true)
      // the board is removed meanwhile: the retry gets 404, and so does the refetch
      const gone = server.cardOnServer(inner.id)
      server.apply([{ _tag: 'delete', id: inner.id, rev: gone.rev }])
      await sync.whenIdle()
      expect(sync.offline).toBe(false)
    })
  })

  // U1: a server hiccup or lost connection must never roll back what the user did.
  describe('offline (no HTTP status) and 5xx: keep the ops and retry the same batch', () => {
    const flaky = (failures: Array<'500' | 'network'>) => {
      const calls: Array<{ ops: ReadonlyArray<Op>, batchId?: string }> = []
      const transport: SyncTransport = {
        getBoard: server.transport.getBoard,
        applyOps: async (ops, batchId) => {
          calls.push({ ops, batchId })
          const failure = failures.shift()
          if (failure === '500') {
            throw httpError(500, 'Server Error')
          }
          if (failure === 'network') {
            throw networkError()
          }
          return server.apply(ops, batchId)
        }
      }
      return { transport, calls }
    }

    it('keeps ops through 500s and network errors, retries with backoff and saves them once the server is back', async () => {
      const dropped: Array<Op> = []
      const statuses: Array<boolean> = []
      const { transport, calls } = flaky(['500', 'network', '500'])
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops), onOffline: o => statuses.push(o) }, { baseMs: 5, maxMs: 20 })
      await sync.load()
      const created = note()
      sync.apply([{ _tag: 'create', card: created }])
      await sleep(2)
      expect(sync.offline).toBe(true)
      // still shown locally while offline, and later edits queue behind it
      expect(sync.cards.map(c => c.id)).toContain(created.id)
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 77 } }])
      await sync.whenIdle()
      expect(dropped).toEqual([])
      expect(calls).toHaveLength(5) // the failed batch is retried as is; the later edit goes after it
      expect(server.cardOnServer(created.id)).toMatchObject({ x: 77 })
      expect(sync.offline).toBe(false)
      expect(statuses).toEqual([true, false])
    })

    it('retries send exactly the same batch id and ops', async () => {
      const { transport, calls } = flaky(['network', '500'])
      const sync = newSync(transport)
      await sync.load()
      sync.apply([{ _tag: 'create', card: note() }])
      await sync.whenIdle()
      expect(calls).toHaveLength(3)
      expect(calls[0]!.batchId).toBeDefined()
      expect(new Set(calls.map(c => c.batchId)).size).toBe(1)
      expect(calls[1]!.ops).toEqual(calls[0]!.ops)
      expect(calls[2]!.ops).toEqual(calls[0]!.ops)
      expect(server.batchesApplied()).toBe(1)
    })

    it('flush retries at once while offline (a Retry button)', async () => {
      const { transport } = flaky(['network'])
      const sync = newSync(transport, {}, { baseMs: 60_000, maxMs: 60_000 })
      await sync.load()
      const created = note()
      sync.apply([{ _tag: 'create', card: created }])
      await sleep(5)
      expect(sync.offline).toBe(true)
      await sync.flush()
      expect(sync.offline).toBe(false)
      expect(server.cardOnServer(created.id)).toBeDefined()
    })

    it('flush resolves while offline instead of hanging', async () => {
      const transport: SyncTransport = { getBoard: server.transport.getBoard, applyOps: () => Promise.reject(networkError()) }
      const sync = newSync(transport, {}, { baseMs: 60_000, maxMs: 60_000 })
      await sync.load()
      sync.apply([{ _tag: 'create', card: note() }])
      const outcome = await Promise.race([sync.flush().then(() => 'resolved'), sleep(500).then(() => 'hung')])
      expect(outcome).toBe('resolved')
      expect(sync.pending).toBe(true)
    })

    it.each([
      ['a long network outage', 12, () => networkError()],
      ['four 5xx in a row (under the cap)', 4, () => httpError(503, 'Unavailable')]
    ] as const)('%s never throws away typing; it saves when writes recover', async (_name, count, failure) => {
      const a = { ...note(), content: noteContent('a0') }
      seed(a)
      let failures: number = count
      const transport: SyncTransport = {
        getBoard: server.transport.getBoard,
        applyOps: async (ops, batchId) => {
          if (failures-- > 0) {
            throw failure()
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) }, { baseMs: 1, maxMs: 2 })
      await sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { content: { doc: textDoc('important typing') } } }])
      await sync.whenIdle()
      expect(dropped).toEqual([])
      expect(server.cardOnServer(a.id).content).toMatchObject({ text: 'important typing' })
    })

    it.each([500, 408, 429])('a deterministic %i is retried 5 times, then the batch is dropped after a refetch and saving goes on', async (status) => {
      const a = note()
      seed(a)
      let sends = 0
      let failing = true
      const transport: SyncTransport = {
        getBoard: server.transport.getBoard,
        applyOps: async (ops, batchId) => {
          sends++
          if (failing) {
            throw httpError(status, 'Server Error')
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) }, { baseMs: 1, maxMs: 2 })
      await sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 41 } }])
      await sync.whenIdle()
      expect(sends).toBe(5)
      expect(dropped.map(idOf)).toEqual([a.id])
      expect(sync.pending).toBe(false)
      expect(sync.offline).toBe(false)
      expect(sync.cards.find(c => c.id === a.id)).toMatchObject({ x: a.x })
      // the poisoned batch no longer blocks later saves
      failing = false
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 99 } }])
      await sync.whenIdle()
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 99 })
    })

    it('after a give-up whose refetch fails, the batch gets its full 5 HTTP retries again (R4-004)', async () => {
      const a = note()
      seed(a)
      let sends = 0
      let gets = 0
      const transport: SyncTransport = {
        getBoard: async (id) => {
          if (++gets === 2) {
            throw networkError() // the give-up's refetch
          }
          return server.view(id)
        },
        applyOps: async (ops, batchId) => {
          if (++sends <= 7) {
            throw httpError(503, 'Unavailable')
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) }, { baseMs: 1, maxMs: 2 })
      await sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 41 } }])
      await sync.whenIdle()
      expect(dropped).toEqual([])
      expect(sends).toBe(8)
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 41 })
    })

    it('status-less failures keep retrying past the cap', async () => {
      const a = note()
      seed(a)
      let failures = 9
      const transport: SyncTransport = {
        getBoard: server.transport.getBoard,
        applyOps: async (ops, batchId) => {
          if (failures-- > 0) {
            throw networkError()
          }
          return server.apply(ops, batchId)
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) }, { baseMs: 1, maxMs: 2 })
      await sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 41 } }])
      await sync.whenIdle()
      expect(dropped).toEqual([])
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 41 })
    })

    it('reloading while changes are pending keeps them visible and queued (back to a board, trash restore)', async () => {
      const a = note()
      seed(a)
      let online = false
      const transport: SyncTransport = {
        getBoard: server.transport.getBoard,
        applyOps: async (ops, batchId) => {
          if (!online) {
            throw networkError()
          }
          return server.apply(ops, batchId)
        }
      }
      const sync = newSync(transport)
      await sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 41 } }])
      await sleep(2)
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { y: 42 } }])
      await sync.load()
      expect(sync.cards.find(c => c.id === a.id)).toMatchObject({ x: 41, y: 42 })
      expect(sync.pending).toBe(true)
      online = true
      await sync.whenIdle()
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 41, y: 42 })
    })
  })

  describe('a live reload racing our own batch', () => {
    it('a view read before our batch committed does not roll the confirmed batch back', async () => {
      const a = note()
      seed(a)
      let reads = 0
      let release: () => void = () => {}
      const gate = new Promise<void>(r => (release = r))
      const transport: SyncTransport = {
        ...server.transport,
        getBoard: async (id) => {
          const view = server.view(id) // read now; it is stale by the time it arrives
          if (++reads === 2) {
            await gate
          }
          return view
        }
      }
      const dropped: Array<Op> = []
      const sync = newSync(transport, { onDrop: ops => dropped.push(...ops) })
      await sync.load()
      const reload = sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: 41 } }])
      await sync.flush() // commits and confirms while the view is still on its way
      release()
      await reload
      expect(sync.cards.find(c => c.id === a.id)).toMatchObject({ x: 41, rev: 2 })
      expect(sync.rev(a.id)).toBe(2)
      // the next edit is stamped with the confirmed rev: no 409
      sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { y: 5 } }])
      await sync.flush()
      expect(dropped).toEqual([])
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 41, y: 5, rev: 3 })
    })

    it('a reload that keeps reading stale views never applies one (R3-003)', async () => {
      const a = note()
      seed(a)
      let x = 0
      let racing = false
      const transport: SyncTransport = {
        ...server.transport,
        getBoard: async (id) => {
          const view = server.view(id)
          if (racing) {
            // every read is overtaken by one of our batches committing
            sync.apply([{ _tag: 'update', id: a.id, rev: -1, set: { x: ++x } }])
            await sync.flush()
          }
          return view
        }
      }
      const sync: BoardSync = newSync(transport)
      await sync.load()
      racing = true
      await sync.load()
      racing = false
      const confirmed = server.cardOnServer(a.id)
      expect(sync.cards.find(c => c.id === a.id)).toMatchObject({ x: confirmed.x, rev: confirmed.rev })
      expect(sync.rev(a.id)).toBe(confirmed.rev)
    })
  })

  // R3-002: a draft is saved against the rev it was taken at, not the latest known one.
  describe('a draft saved against the rev it was taken at', () => {
    const edit = (id: CardId, text: string): Op => ({ _tag: 'update', id, rev: -1, set: { content: { doc: textDoc(text) } } })

    it('another member\'s change that a live reload brought in makes the draft conflict: 409, copy kept', async () => {
      const original = { ...note({ x: 100, y: 200 }), content: noteContent('original') }
      seed(original)
      const copies: Array<string> = []
      const sync = newSync(server.transport, { onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      const base = { rev: sync.rev(original.id) } // the editor opens: draft taken at rev 1
      server.apply([{ _tag: 'update', id: original.id, rev: 1, set: { content: noteContent('from a teammate') } }])
      await sync.load() // the live reload brings it in while the draft is open
      expect(sync.rev(original.id)).toBe(2)
      sync.apply([basedOn(edit(original.id, 'mine'), base)])
      await sync.flush()
      await sync.whenIdle()
      expect(server.cardOnServer(original.id).content).toMatchObject({ text: 'from a teammate' })
      expect(copies).toHaveLength(1)
      expect(server.cardOnServer(copies[0]!).content).toMatchObject({ text: 'mine' })
    })

    it('two consecutive saves from one draft do not conflict with themselves', async () => {
      const original = { ...note(), content: noteContent('original') }
      seed(original)
      const copies: Array<string> = []
      const dropped: Array<Op> = []
      const sync = newSync(server.transport, { onConflictCopy: ids => copies.push(...ids), onDrop: ops => dropped.push(...ops) })
      await sync.load()
      const base = { rev: sync.rev(original.id) }
      sync.apply([basedOn(edit(original.id, 'first'), base)])
      await sync.flush()
      expect(base.rev).toBe(2) // refreshed by its own confirmed save
      // the second save is made while the first is still in flight
      sync.apply([basedOn(edit(original.id, 'second'), base)])
      void sync.flush()
      sync.apply([basedOn(edit(original.id, 'third'), base)])
      await sync.whenIdle()
      expect({ copies, dropped }).toEqual({ copies: [], dropped: [] })
      expect(server.cardOnServer(original.id)).toMatchObject({ content: { text: 'third' }, rev: 4 })
    })

    it('a draft save kept after a conflict on another card keeps its base rev (R3-003)', async () => {
      const draftCard = { ...note(), content: noteContent('original') }
      const other = note()
      seed(draftCard, other)
      let refetches = 0
      let failedOnce = false
      const transport: SyncTransport = {
        applyOps: async (ops, batchId) => {
          try {
            return server.apply(ops, batchId)
          } catch (error) {
            failedOnce = true
            throw error
          }
        },
        getBoard: async (id) => {
          if (failedOnce && ++refetches === 1) {
            // a teammate edits the draft's card between our 409 and the refetch
            server.apply([{ _tag: 'update', id: draftCard.id, rev: 1, set: { content: noteContent('from a teammate') } }])
          }
          return server.view(id)
        }
      }
      const copies: Array<string> = []
      const sync = newSync(transport, { onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      const base = { rev: sync.rev(draftCard.id) }
      server.apply([{ _tag: 'update', id: other.id, rev: 1, set: { y: 3 } }]) // makes our op on `other` stale
      sync.apply([basedOn(edit(draftCard.id, 'mine'), base), { _tag: 'update', id: other.id, rev: -1, set: { x: 8 } }])
      await sync.flush()
      await sync.whenIdle()
      expect(server.cardOnServer(draftCard.id).content).toMatchObject({ text: 'from a teammate' })
      expect(copies).toHaveLength(1)
      expect(server.cardOnServer(copies[0]!).content).toMatchObject({ text: 'mine' })
    })

    it('an unmarked update (rev -1, or an engine op with a stale card rev) is still stamped with the latest rev', async () => {
      const a = note()
      seed(a)
      const sync = newSync()
      await sync.load()
      server.apply([{ _tag: 'update', id: a.id, rev: 1, set: { y: 7 } }])
      await sync.load()
      sync.apply([{ _tag: 'update', id: a.id, rev: 1, set: { x: 9 } }])
      await sync.flush()
      expect(server.cardOnServer(a.id)).toMatchObject({ x: 9, y: 7, rev: 3 })
    })
  })

  // A lost response must not lose or duplicate work.
  describe('a committed batch whose response was lost', () => {
    /** Commits send #n on the server, then loses the response. */
    const lossy = (commitThenFail: ReadonlySet<number>, failGets: ReadonlySet<number> = new Set()): SyncTransport => {
      let sends = 0
      let gets = 0
      return {
        getBoard: async (id) => {
          if (failGets.has(++gets)) {
            throw networkError()
          }
          return server.view(id)
        },
        applyOps: async (ops, batchId) => {
          const result = server.apply(ops, batchId)
          if (commitThenFail.has(++sends)) {
            throw networkError()
          }
          return result
        }
      }
    }

    it('a committed create, plus edits made offline, all end up saved once', async () => {
      const dropped: Array<Op> = []
      const sync = newSync(lossy(new Set([1])), { onDrop: ops => dropped.push(...ops) })
      await sync.load()
      const created = note()
      sync.apply([{ _tag: 'create', card: created }])
      await sleep(2)
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { content: { doc: textDoc('typed offline') } } }])
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 777 } }])
      await sync.whenIdle()
      expect(dropped).toEqual([])
      expect(server.cardOnServer(created.id)).toMatchObject({ x: 777, content: { text: 'typed offline' } })
      expect(sync.offline).toBe(false)
    })

    it('a committed content edit makes no copy and drops nothing', async () => {
      const created = { ...note(), content: noteContent('v0') }
      seed(created)
      const dropped: Array<Op> = []
      const copies: Array<string> = []
      const sync = newSync(lossy(new Set([1])), { onDrop: ops => dropped.push(...ops), onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { content: { doc: textDoc('v1') } } }])
      await sleep(2)
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { content: { doc: textDoc('v2') } } }])
      sync.apply([{ _tag: 'update', id: created.id, rev: -1, set: { x: 555 } }])
      await sync.whenIdle()
      expect({ dropped, copies }).toEqual({ dropped: [], copies: [] })
      expect(server.cardOnServer(created.id)).toMatchObject({ x: 555, content: { text: 'v2' } })
    })

    it('a conflict whose refetch fails waits for the connection, then copies and saves as usual', async () => {
      const a = { ...note(), content: noteContent('a') }
      const b = note()
      seed(a, b)
      const copies: Array<string> = []
      const sync = newSync(lossy(new Set(), new Set([2])), { onConflictCopy: ids => copies.push(...ids) })
      await sync.load()
      server.apply([{ _tag: 'update', id: a.id, rev: 1, set: { content: { doc: textDoc('from AI') } } }])
      sync.apply([
        { _tag: 'update', id: a.id, rev: -1, set: { content: { doc: textDoc('mine') } } },
        { _tag: 'update', id: b.id, rev: -1, set: { x: 222 } }
      ])
      await sync.whenIdle()
      expect(copies).toHaveLength(1)
      expect(server.cardOnServer(b.id)).toMatchObject({ x: 222 })
      expect(server.cardOnServer(copies[0]!)).toMatchObject({ content: { text: 'mine' } })
      expect(sync.offline).toBe(false)
    })

    it('the server answers a repeated batch id with the first result without applying it again', () => {
      const created = note()
      const first = server.apply([{ _tag: 'create', card: created }], 'batch-0001')
      const again = server.apply([{ _tag: 'create', card: created }], 'batch-0001')
      expect(again).toEqual(first)
      expect(server.batchesApplied()).toBe(1)
    })
  })
})

describe('reading a rejection (D22)', () => {
  it('reads the status, reason and ids from the api client\'s ApiError', () => {
    expect(failureOf(revisionConflict(['a', 'b']))).toEqual({ status: 409, reason: 'revision_conflict', ids: ['a', 'b'] })
    expect(failureOf(idConflict())).toEqual({ status: 409, reason: 'id_conflict', ids: [] })
    expect(failureOf(notFound())).toEqual({ status: 404, reason: null, ids: [] })
  })

  it('also reads a flat { reason, ids } body', () => {
    expect(failureOf({ statusCode: 409, data: { reason: 'revision_conflict', ids: ['a'] } })).toEqual({ status: 409, reason: 'revision_conflict', ids: ['a'] })
  })

  it('reads a rejection that is not an HTTP failure as having no status', () => {
    for (const error of [networkError(), new Error('x'), 'boom', null, undefined]) {
      expect(failureOf(error)).toEqual({ status: null, reason: null, ids: [] })
    }
  })

  it('revisionConflictIds: only a 409 revision_conflict naming cards', () => {
    expect(revisionConflictIds(revisionConflict(['a']))).toEqual(['a'])
    expect(revisionConflictIds(revisionConflict([]))).toBeNull()
    expect(revisionConflictIds(idConflict())).toBeNull()
    expect(revisionConflictIds(httpError(400, 'invalid', { reason: 'revision_conflict', ids: ['a'] }))).toBeNull()
  })

  it('isTransient: no status, 5xx, 408 and 429 keep the ops; the rest reject them', () => {
    expect([networkError(), httpError(500, 'x'), httpError(503, 'x'), httpError(408, 'x'), httpError(429, 'x')].map(isTransient)).toEqual([true, true, true, true, true])
    expect([httpError(400, 'x'), httpError(401, 'x'), httpError(403, 'x'), notFound(), idConflict(), revisionConflict(['a'])].map(isTransient)).toEqual([false, false, false, false, false, false])
  })
})
