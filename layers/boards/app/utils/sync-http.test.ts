import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import { handleForTest } from '#layers/core/server/http/testing'
import { callApi, makeTestApp, sessionCookie } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { makeApiClient } from '#layers/core/app/utils/api-client'
import type { CardOf } from '#layers/boards/shared/card'
import { newCard, newLine } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'
import { BoardSync, type SyncHooks, type SyncTransport } from './sync'
import { failureOf } from './sync-errors'

// Phase 1 follow-up: the browser's sync against the real ops and board endpoints (not a stub
// server), so the wire shapes, revs, batch ids and D22 failures are the server's own.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

let app: App
let board: CardId

/** The SPA's transport (as `boardTransport` builds it), signed in as `user`, over the real API handler. */
async function transportFor(user: User, slug = 'acme', tab = 'tab-1'): Promise<SyncTransport> {
  const cookie = await sessionCookie(user)
  const api = makeApiClient({
    clientId: tab,
    baseUrl: 'http://localhost',
    fetch: async (input, init) => {
      const request = new Request(input, init)
      request.headers.set('cookie', cookie)
      return handleForTest(app.handle, request)
    }
  })
  return {
    getBoard: boardId => api.boards.get({ params: { slug, boardId } }),
    applyOps: (ops, batchId) => api.boards.applyOps({ params: { slug }, payload: { ops, ...batchId ? { batchId } : {} } })
  }
}

const syncFor = async (user: User, hooks: SyncHooks = {}, transport?: SyncTransport) => {
  const sync = new BoardSync(transport ?? await transportFor(user), board, hooks, 0, { baseMs: 5, maxMs: 10 })
  await sync.load()
  return sync
}

const textDoc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const saved = async (sync: BoardSync) => {
  await sync.flush()
  await sync.whenIdle()
}
/** The board as a fresh tab loads it. */
const fresh = async () => (await syncFor(mia)).cards

beforeEach(async () => {
  const db = await createTestDb()
  await db.insert(users).values([ana, mia, eve].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  app = makeTestApp(db)
  const acmeId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
  await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
  await db.insert(workspaceMembers).values([{ workspaceId: acmeId, userId: mia.id, role: 'member' }])
  board = (await (await callApi(app, 'POST', '/api/workspaces/acme/boards', { as: mia, body: { title: 'Plan' } })).json()).id
})
afterEach(() => app.dispose())

describe('BoardSync over the real endpoints', () => {
  it('saves creates, edits, moves into a column and deletes, and a fresh tab loads the same board', async () => {
    const sync = await syncFor(mia)
    const note = newCard('note', { boardId: board, x: 10, y: 20 })
    const column = newCard('column', { boardId: board })
    sync.apply([{ _tag: 'create', card: note }, { _tag: 'create', card: column }])
    sync.apply([{ _tag: 'update', id: note.id, rev: -1, set: { content: { doc: textDoc('hello there') } } }])
    await saved(sync)
    sync.apply([{ _tag: 'move', id: note.id, rev: -1, to: { boardId: board, columnId: column.id } }])
    const gone = newCard('todo', { boardId: board })
    sync.apply([{ _tag: 'create', card: gone }])
    await saved(sync)
    sync.apply([{ _tag: 'delete', id: gone.id, rev: -1 }])
    await saved(sync)

    const loaded = await fresh()
    const stored = loaded.find(c => c.id === note.id) as CardOf<'note'>
    expect(stored).toMatchObject({ columnId: column.id, content: { text: 'hello there', markdown: 'hello there' } })
    expect(stored.rev).toBe(sync.rev(note.id))
    expect(loaded.map(c => c.id).sort()).toEqual([note.id, column.id].sort())
    expect(sync.cards.map(c => c.id).sort()).toEqual([note.id, column.id].sort())
  })

  it('a stale move from another tab is dropped as a revision conflict and the tab takes the server\'s card', async () => {
    const first = await syncFor(mia)
    const note = newCard('note', { boardId: board, x: 0, y: 0 })
    first.apply([{ _tag: 'create', card: note }])
    await saved(first)
    const dropped: Array<{ ops: ReadonlyArray<Op>, status: number | null, reason: string | null }> = []
    const second = await syncFor(ana, { onDrop: (ops, error) => dropped.push({ ops, ...failureOf(error) }) })

    first.apply([{ _tag: 'update', id: note.id, rev: -1, set: { x: 100 } }])
    await saved(first)
    second.apply([{ _tag: 'update', id: note.id, rev: -1, set: { x: 999 } }])
    await saved(second)

    expect(dropped).toMatchObject([{ status: 409, reason: 'revision_conflict' }])
    expect(second.cards.find(c => c.id === note.id)).toMatchObject({ x: 100 })
    expect((await fresh()).find(c => c.id === note.id)).toMatchObject({ x: 100 })
  })

  it('keeps a conflicting note edit as a copy (U2): both texts end up on the board', async () => {
    const first = await syncFor(mia)
    const note = newCard('note', { boardId: board, x: 100, y: 200 })
    first.apply([{ _tag: 'create', card: note }])
    await saved(first)
    const copies: Array<CardId> = []
    const second = await syncFor(ana, { onConflictCopy: ids => copies.push(...ids) })

    first.apply([{ _tag: 'update', id: note.id, rev: -1, set: { content: { doc: textDoc('from mia') } } }])
    await saved(first)
    second.apply([{ _tag: 'update', id: note.id, rev: -1, set: { content: { doc: textDoc('from ana') } } }])
    await saved(second)

    expect(copies).toHaveLength(1)
    const loaded = await fresh()
    expect(loaded.find(c => c.id === note.id)).toMatchObject({ content: { text: 'from mia' } })
    expect(loaded.find(c => c.id === copies[0])).toMatchObject({ type: 'note', x: note.x + 24, y: note.y + 24, content: { text: 'from ana' } })
  })

  it('resends a batch whose answer was lost with the same batch id, and the server applies it once', async () => {
    const real = await transportFor(mia)
    let lose = true
    const batchIds: Array<string | undefined> = []
    const flaky: SyncTransport = {
      getBoard: id => real.getBoard(id),
      applyOps: async (ops, batchId) => {
        batchIds.push(batchId)
        const result = await real.applyOps(ops, batchId)
        if (lose) {
          lose = false
          throw new TypeError('Failed to fetch') // committed, but the answer never came back
        }
        return result
      }
    }
    const sync = await syncFor(mia, {}, flaky)
    const note = newCard('note', { boardId: board })
    sync.apply([{ _tag: 'create', card: note }, { _tag: 'update', id: note.id, rev: -1, set: { x: 7 } }])
    await sync.flush()
    expect(sync.offline).toBe(true)
    await sync.whenIdle()

    expect(batchIds).toHaveLength(2)
    expect(batchIds[1]).toBe(batchIds[0])
    expect(sync.offline).toBe(false)
    const loaded = await fresh()
    expect(loaded.filter(c => c.id === note.id)).toMatchObject([{ x: 7, rev: 1 }])
    expect(sync.rev(note.id)).toBe(1)
  })

  it('drops a batch the server refuses as invalid and rolls the tab back to the server\'s board', async () => {
    const theirBoard = (await (await callApi(app, 'POST', '/api/workspaces/evil/boards', { as: eve, body: {} })).json()).id as CardId
    const theirs = newCard('note', { boardId: theirBoard })
    await callApi(app, 'POST', '/api/workspaces/evil/boards/ops', { as: eve, body: { ops: [{ _tag: 'create', card: theirs }] } })
    const dropped: Array<number | null> = []
    const sync = await syncFor(mia, { onDrop: (_, error) => dropped.push(failureOf(error).status) })
    const mine = newCard('note', { boardId: board })
    const line = newLine(board, { _tag: 'card', id: mine.id }, { _tag: 'card', id: theirs.id })

    sync.apply([{ _tag: 'create', card: mine }, { _tag: 'create', card: line }])
    expect(sync.cards).toHaveLength(2)
    await saved(sync)

    expect(dropped).toEqual([400])
    expect(sync.cards).toEqual([])
    expect(await fresh()).toEqual([])
  })

  it('a board of another workspace reads as missing, and the sync holds no cards for it', async () => {
    const theirBoard = (await (await callApi(app, 'POST', '/api/workspaces/evil/boards', { as: eve, body: {} })).json()).id as CardId
    const sync = new BoardSync(await transportFor(mia), theirBoard, {}, 0, { baseMs: 5, maxMs: 10 })
    const failure = await sync.load().then(() => undefined, (error: unknown) => failureOf(error))
    expect(failure).toMatchObject({ status: 404 })
    expect(sync.cards).toEqual([])
  })
})
