import { beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { eq } from 'drizzle-orm'
import { deleteProject } from '#layers/projects/server/usecases/testing'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { createProjectUpdateRepository } from '#layers/projects/server/infrastructure/project-update-repository'
import { createProjectMilestoneRepository } from '#layers/projects/server/infrastructure/project-milestone-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { users } from '#layers/auth/server/db/schema'
import { newCard, newLine } from '../../shared/defaults'
import type { CardId } from '../../shared/ids'
import { boardAppliedBatches, boardCards } from '../db/schema'
import { BoardWriteLock } from '../domain/ports'
import { createBoardRepository } from '../infrastructure/board-repository'
import { applyBoardOps, createBoard, getBoard, listBoards, purgeBoards, run } from './testing'
import { boardsWorld } from './fixture'
import type { BoardsWorld } from './fixture'

let w: BoardsWorld
/** What the use-cases announced, as `[workspaceId, boardIds]`. */
let announced: Array<[string, string[]]>

const world = async (limits: Parameters<typeof boardsWorld>[0] = {}) => {
  announced = []
  return boardsWorld({ boardsEvents: (workspaceId, { boardIds }) => announced.push([workspaceId, [...boardIds].sort()]), ...limits })
}

beforeEach(async () => {
  w = await world()
})

const projectOf = async (id: string) => (await w.stored(id))?.projectId
const sorted = (...ids: string[]) => [...ids].sort()
const DAY = 86_400_000

describe('create, list and get a board (S1)', () => {
  it('creates a top-level board for the workspace, by its creator', async () => {
    const board = await createBoard(w.deps, 'mia', 'acme', { title: 'Ideas' })

    expect(board).toEqual({ id: expect.any(String), title: 'Ideas', icon: null, projectId: null, createdBy: 'mia', createdAt: w.clock.now, updatedAt: w.clock.now })
    expect(await w.get(board.id)).toMatchObject({ type: 'board', boardId: null, columnId: null, rev: 1, deletedAt: null, content: { title: 'Ideas', icon: null } })
    expect(await w.stored(board.id)).toMatchObject({ projectId: null, createdBy: 'mia' })
    expect(await getBoard(w.deps, 'zed', 'acme', board.id)).toMatchObject({ board: { id: board.id }, path: [{ id: board.id }], projectId: null, cards: [] })
  })

  it('gives a board without a title the default one', async () => {
    expect((await createBoard(w.deps, 'mia', 'acme')).title).toBe('New board')
  })

  it('creates a board for one project of the workspace, fixed from then on', async () => {
    const board = await createBoard(w.deps, 'mia', 'acme', { projectId: w.launchId })

    expect(board.projectId).toBe(w.launchId)
    expect(await projectOf(board.id)).toBe(w.launchId)
    expect(await getBoard(w.deps, 'mia', 'acme', board.id)).toMatchObject({ projectId: w.launchId })
  })

  it('answers not_found for a project of another workspace or a missing one, and writes nothing', async () => {
    const before = await w.snapshot()

    await expect(createBoard(w.deps, 'mia', 'acme', { projectId: w.evilProjectId })).rejects.toMatchObject({ _tag: 'NotFound', code: 'not_found', message: 'Project not found' })
    await expect(createBoard(w.deps, 'mia', 'acme', { projectId: 'nope' })).rejects.toMatchObject({ _tag: 'NotFound', message: 'Project not found' })
    expect(await w.snapshot()).toEqual(before)
    expect(announced).toEqual([])
  })

  it('lists live top-level boards by title: all, a project\'s, or the workspace\'s own', async () => {
    const zeta = await w.board('mia', { title: 'Zeta' })
    const alpha = await w.board('mia', { title: 'alpha', projectId: w.launchId })
    const gone = await w.board('mia', { title: 'Gone', projectId: w.launchId })
    await w.make(alpha, 'board')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: gone, rev: 1 }])
    await w.board('eve', { title: 'Evil' }, 'evil')
    const ids = async (filter = {}) => (await listBoards(w.deps, 'zed', 'acme', filter)).map(b => b.id)

    expect(await ids()).toEqual([alpha, zeta])
    expect(await ids({ projectId: w.launchId })).toEqual([alpha])
    expect(await ids({ projectId: null })).toEqual([zeta])
    await expect(listBoards(w.deps, 'zed', 'acme', { projectId: w.evilProjectId })).rejects.toMatchObject({ _tag: 'NotFound' })
  })

  it('shows only members their workspace\'s boards', async () => {
    const mine = await w.board('mia')
    const theirs = await w.board('eve', {}, 'evil')

    await expect(listBoards(w.deps, 'eve', 'acme')).rejects.toMatchObject({ _tag: 'NotFound', message: 'Workspace not found' })
    await expect(createBoard(w.deps, 'eve', 'acme')).rejects.toMatchObject({ _tag: 'NotFound' })
    await expect(getBoard(w.deps, 'eve', 'acme', mine)).rejects.toMatchObject({ _tag: 'NotFound' })
    await expect(w.ops('eve', 'acme', [])).rejects.toMatchObject({ _tag: 'NotFound' })
    await expect(getBoard(w.deps, 'mia', 'acme', theirs)).rejects.toMatchObject({ _tag: 'BoardNotFound' })
    await expect(getBoard(w.deps, 'mia', 'nope', mine)).rejects.toMatchObject({ _tag: 'NotFound' })
  })

  it('the board view holds the cards on it that are not trashed, not those in a trashed column', async () => {
    const board = await w.board()
    const col = await w.make(board, 'column')
    const inColumn = await w.make(board, 'note', { columnId: col.id })
    const loose = await w.make(board, 'note')
    const trashed = await w.make(board, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: trashed.id, rev: 1 }])
    expect((await getBoard(w.deps, 'mia', 'acme', board)).cards.map(c => c.id).sort()).toEqual(sorted(col.id, inColumn.id, loose.id))

    await w.ops('mia', 'acme', [{ _tag: 'delete', id: col.id, rev: 1 }])

    expect((await getBoard(w.deps, 'mia', 'acme', board)).cards.map(c => c.id)).toEqual([loose.id])
  })
})

describe('top-level boards (D19, S4)', () => {
  it('only its creator, owners and admins delete a top-level board', async () => {
    const board = await w.board('mia')
    const before = await w.snapshot()

    await expect(w.ops('zed', 'acme', [{ _tag: 'delete', id: board, rev: 1 }])).rejects.toMatchObject({ _tag: 'Forbidden', code: 'forbidden' })
    expect(await w.snapshot()).toEqual(before)

    await w.ops('mia', 'acme', [{ _tag: 'delete', id: board, rev: 1 }])
    const byAdmin = await w.board('mia')
    await w.ops('bob', 'acme', [{ _tag: 'delete', id: byAdmin, rev: 1 }])
    const byOwner = await w.board('mia')
    await w.ops('ana', 'acme', [{ _tag: 'delete', id: byOwner, rev: 1 }])
    expect(await Promise.all([board, byAdmin, byOwner].map(async id => (await w.get(id)).deletedAt !== null))).toEqual([true, true, true])
  })

  it('anyone deletes a card or a nested board below a top-level board', async () => {
    const board = await w.board('mia')
    const nested = await w.make(board, 'board', {}, 'mia')
    const note = await w.make(board, 'note', {}, 'mia')

    await w.ops('zed', 'acme', [{ _tag: 'delete', id: nested.id, rev: 1 }, { _tag: 'delete', id: note.id, rev: 1 }])

    expect((await w.get(note.id)).deletedAt).not.toBeNull()
  })

  it('a non-creator cannot move a top-level board into another board, so move-then-delete fails', async () => {
    const mine = await w.board('mia')
    const theirs = await w.board('zed')
    const before = await w.snapshot()

    await expect(w.ops('zed', 'acme', [
      { _tag: 'move', id: mine, rev: 1, to: { boardId: theirs, columnId: null } },
      { _tag: 'delete', id: mine, rev: 1 }
    ])).rejects.toMatchObject({ _tag: 'Forbidden' })
    expect(await w.snapshot()).toEqual(before)
    expect((await w.get(mine)).boardId).toBeNull()
  })

  it('its creator or an admin may move a top-level board into another board; anyone may then delete it', async () => {
    const mine = await w.board('mia')
    const adminsOwn = await w.board('mia')
    const theirs = await w.board('zed')

    await w.ops('mia', 'acme', [{ _tag: 'move', id: mine, rev: 1, to: { boardId: theirs, columnId: null } }])
    await w.ops('bob', 'acme', [{ _tag: 'move', id: adminsOwn, rev: 1, to: { boardId: theirs, columnId: null } }])
    await w.ops('zed', 'acme', [{ _tag: 'delete', id: mine, rev: 2 }])

    expect((await w.get(mine))).toMatchObject({ boardId: theirs })
    expect((await w.get(mine)).deletedAt).not.toBeNull()
    expect(await listBoards(w.deps, 'zed', 'acme')).toHaveLength(1)
  })

  it('a board whose creator\'s account is gone is deleted by owners and admins only', async () => {
    const board = await w.board('mia')
    await w.db.update(boardCards).set({ createdBy: null }).where(eq(boardCards.id, board))

    await expect(w.ops('mia', 'acme', [{ _tag: 'delete', id: board, rev: 1 }])).rejects.toMatchObject({ _tag: 'Forbidden' })
    await w.ops('bob', 'acme', [{ _tag: 'delete', id: board, rev: 1 }])
  })
})

describe('limits (D14, S4)', () => {
  it('rejects a batch of more ops than the limit, writing nothing', async () => {
    w = await world({ limits: { maxOpsPerBatch: 2 } })
    const board = await w.board()
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [1, 2, 3].map(() => ({ _tag: 'create' as const, card: newCard('note', { boardId: board }) })))).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
    await w.ops('mia', 'acme', [1, 2].map(() => ({ _tag: 'create' as const, card: newCard('note', { boardId: board }) })))
  })

  it('rejects a note over the text limit and a to-do list over the item limit', async () => {
    w = await world({ limits: { maxNoteText: 5, maxTodoItems: 2 } })
    const board = await w.board()
    const note = await w.make(board, 'note')
    const todo = await w.make(board, 'todo')
    const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const item = (id: string) => ({ id, text: id, done: false })
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 1, set: { content: { doc: doc('abcdef') } } }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: todo.id, rev: 1, set: { content: { title: '', items: [item('a'), item('b'), item('c')] } } }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
    await w.ops('mia', 'acme', [
      { _tag: 'update', id: note.id, rev: 1, set: { content: { doc: doc('abcde') } } },
      { _tag: 'update', id: todo.id, rev: 1, set: { content: { title: '', items: [item('a'), item('b')] } } }
    ])
  })

  it('rejects boards nested deeper than the limit, by create or by move', async () => {
    w = await world({ limits: { maxBoardDepth: 3 } })
    const top = await w.board()
    const second = await w.make(top, 'board')
    const third = await w.make(second.id, 'board')
    const spare = await w.board()
    const spareChild = await w.make(spare, 'board')
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('board', { boardId: third.id }) }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    // `spare` has a board in it: under `second` it would reach level 4.
    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: spare, rev: 1, to: { boardId: second.id, columnId: null } }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
    await w.make(third.id, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'move', id: spareChild.id, rev: 1, to: { boardId: second.id, columnId: null } }])
  })

  it('rejects a batch that takes the workspace over its card limit, whole, and counts top-level boards', async () => {
    w = await world({ limits: { maxCardsPerWorkspace: 4 } })
    const top = await w.board()
    const note = await w.make(top, 'note')
    await w.board()
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [
      { _tag: 'update', id: note.id, rev: 1, set: { x: 5 } },
      { _tag: 'create', card: newCard('note', { boardId: top }) },
      { _tag: 'create', card: newCard('note', { boardId: top }) }
    ])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(createBoard(w.deps, 'mia', 'acme')).resolves.toBeDefined()
    await expect(createBoard(w.deps, 'mia', 'acme')).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect((await w.snapshot()).length).toBe(before.length + 1)
    expect((await w.get(note.id)).x).toBe(note.x)
    // Another workspace has its own count; deleting frees room.
    await w.board('eve', {}, 'evil')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])
    await w.make(top, 'note')
  })

  it('doesn\'t count cards on a trashed board or in a trashed column, so deleting a board frees room (phase 1 follow-up)', async () => {
    w = await world({ limits: { maxCardsPerWorkspace: 6 } })
    const top = await w.board()
    const inner = await w.make(top, 'board')
    await w.make(inner.id, 'note')
    await w.make(inner.id, 'note')
    const column = await w.make(top, 'column')
    await w.make(top, 'note', { columnId: column.id })
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: top }) }])).rejects.toMatchObject({ _tag: 'InvalidOp' })

    // trashing the board and adding in one batch counts the board's notes as gone already
    await w.ops('mia', 'acme', [
      { _tag: 'delete', id: inner.id, rev: 1 },
      { _tag: 'create', card: newCard('note', { boardId: top }) },
      { _tag: 'create', card: newCard('note', { boardId: top }) }
    ])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: column.id, rev: 1 }])
    await w.make(top, 'note')

    // restoring the board brings its notes back into the count: 4 live + the board and its 2 notes
    await expect(w.ops('mia', 'acme', [{ _tag: 'restore', id: inner.id, rev: 2 }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await w.ops('mia', 'acme', [{ _tag: 'restore', id: column.id, rev: 2 }])
    expect((await w.get(column.id)).deletedAt).toBeNull()
  })

  it('counts a board restored out of a trashed board, with its cards, in the batch that adds (review R3-002)', async () => {
    w = await world({ limits: { maxCardsPerWorkspace: 5 } })
    const top = await w.board()
    const bin = await w.make(top, 'board')
    const parked = await w.make(bin.id, 'board')
    await w.make(parked.id, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: parked.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: bin.id, rev: 1 }])
    await w.make(top, 'note')
    // live: top and the note. The parked board comes back out of the trashed bin with its note: 4, plus one new: 5
    await w.ops('mia', 'acme', [
      { _tag: 'restore', id: parked.id, rev: 2 },
      { _tag: 'create', card: newCard('note', { boardId: top }) }
    ])
    expect((await w.get(parked.id)).boardId).not.toBe(bin.id)
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: top }) }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('lets a batch that adds nothing through when the workspace is over a lowered limit', async () => {
    const top = await w.board()
    const notes = [await w.make(top, 'note'), await w.make(top, 'note'), await w.make(top, 'note')]
    const lowered = { ...w.deps, limits: { maxCardsPerWorkspace: 2 } }

    await expect(createBoard(lowered, 'mia', 'acme')).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'delete', id: notes[0]!.id, rev: 1 }])).resolves.toBeDefined()
  })
})

describe('batch ids (D16)', () => {
  it('answers a retried batch with its first result and applies it once', async () => {
    const board = await w.board()
    const note = newCard('note', { boardId: board })
    const ops = [{ _tag: 'create' as const, card: note }, { _tag: 'update' as const, id: note.id, rev: 0, set: { x: 7 } }]
    const first = await w.ops('mia', 'acme', ops, 'batch-0001')
    announced = []

    const again = await w.ops('mia', 'acme', ops, 'batch-0001')

    expect(again).toEqual(first)
    expect(await w.get(note.id)).toMatchObject({ x: 7, rev: 1 })
    expect(announced).toEqual([])
    expect(await w.db.select().from(boardAppliedBatches)).toHaveLength(1)
  })

  it('refuses a batch id reused for different ops, with InvalidOp, and changes nothing', async () => {
    const board = await w.board()
    await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board }) }], 'batch-0001')
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board }) }], 'batch-0001'))
      .rejects.toMatchObject({ _tag: 'InvalidOp', reason: 'Batch id already used for different changes' })
    expect(await w.snapshot()).toEqual(before)
  })

  it('applies the same id from another member, or another workspace, as its own batch', async () => {
    const board = await w.board()
    const evilBoard = await w.board('eve', {}, 'evil')
    const note = (boardId: CardId) => newCard('note', { boardId })
    const ids = [note(board), note(board), note(evilBoard)]

    await w.ops('mia', 'acme', [{ _tag: 'create', card: ids[0]! }], 'batch-0001')
    await w.ops('zed', 'acme', [{ _tag: 'create', card: ids[1]! }], 'batch-0001')
    await w.ops('eve', 'evil', [{ _tag: 'create', card: ids[2]! }], 'batch-0001')

    expect(await Promise.all(ids.map(async c => (await w.stored(c.id))?.createdBy))).toEqual(['mia', 'zed', 'eve'])
    expect(await w.db.select().from(boardAppliedBatches)).toHaveLength(3)
  })

  it('does not record a rejected batch: its id can carry the corrected ops', async () => {
    const board = await w.board()
    const note = await w.make(board, 'note')

    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 9, set: { x: 1 } }], 'batch-0001')).rejects.toMatchObject({ _tag: 'RevisionConflict' })
    await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 1, set: { x: 1 } }], 'batch-0001')

    expect((await w.get(note.id)).x).toBe(1)
  })

  it('applies two copies of one batch arriving together once, both getting its result', async () => {
    const board = await w.board()
    const ops = [{ _tag: 'create' as const, card: newCard('note', { boardId: board }) }]

    const [a, b] = await Promise.all([w.ops('mia', 'acme', ops, 'batch-twin1'), w.ops('mia', 'acme', ops, 'batch-twin1')])

    expect(a).toEqual(b)
    expect(await w.db.select().from(boardAppliedBatches)).toHaveLength(1)
  })
})

describe('workspace scoping (D21, S4)', () => {
  let theirBoard: CardId
  let theirNote: CardId

  beforeEach(async () => {
    theirBoard = await w.board('eve', {}, 'evil')
    theirNote = (await w.make(theirBoard, 'note', {}, 'eve', 'evil')).id
  })

  it('refuses update, move, delete and restore ops naming another workspace\'s card, changing nothing there', async () => {
    const mine = await w.board()
    const note = await w.make(mine, 'note')
    await w.ops('eve', 'evil', [{ _tag: 'create', card: newCard('note', { boardId: theirBoard }) }])
    const trashedTheirs = await w.make(theirBoard, 'note', {}, 'eve', 'evil')
    await w.ops('eve', 'evil', [{ _tag: 'delete', id: trashedTheirs.id, rev: 1 }])
    const before = await w.snapshot()

    for (const op of [
      { _tag: 'update' as const, id: theirNote, rev: 1, set: { x: 1 } },
      { _tag: 'move' as const, id: theirNote, rev: 1, to: { boardId: mine, columnId: null } },
      { _tag: 'delete' as const, id: theirNote, rev: 1 },
      { _tag: 'delete' as const, id: theirBoard, rev: 1 },
      { _tag: 'restore' as const, id: trashedTheirs.id, rev: 2 },
      { _tag: 'move' as const, id: note.id, rev: 1, to: { boardId: theirBoard, columnId: null } }
    ]) {
      await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 1, set: { x: 3 } }, op]), op._tag).rejects.toMatchObject({ _tag: expect.stringMatching(/NotFound$/) })
    }
    expect(await w.snapshot()).toEqual(before)
  })

  it('answers a create with another workspace\'s card id as IdConflict, as for its own', async () => {
    const mine = await w.board()
    const own = await w.make(mine, 'note')
    const before = await w.snapshot()

    const foreign = await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: mine, id: theirNote }) }]).catch((e: unknown) => e)
    const sameWorkspace = await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: mine, id: own.id }) }]).catch((e: unknown) => e)

    expect(foreign).toMatchObject({ _tag: 'IdConflict', id: theirNote })
    expect(sameWorkspace).toMatchObject({ _tag: 'IdConflict' })
    expect((foreign as Error).message.replace(theirNote, 'ID')).toBe((sameWorkspace as Error).message.replace(own.id, 'ID'))
    expect(await w.snapshot()).toEqual(before)
  })

  it('rolls the whole batch back when a create hits an id taken at the same time in another workspace', async () => {
    const mine = await w.board()
    const id = newCard('note', { boardId: mine }).id
    const notesBefore = (await w.snapshot()).filter(row => row.type === 'note').length
    const results = await Promise.allSettled([
      w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: mine, id }) }, { _tag: 'create', card: newCard('note', { boardId: mine }) }]),
      w.ops('eve', 'evil', [{ _tag: 'create', card: newCard('note', { boardId: theirBoard, id }) }, { _tag: 'create', card: newCard('note', { boardId: theirBoard }) }])
    ])

    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const loser = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    expect(loser.reason).toMatchObject({ _tag: 'IdConflict', id })
    // The winner's two cards are there, the loser's second card is not.
    expect((await w.snapshot()).filter(row => row.id === id)).toHaveLength(1)
    expect((await w.snapshot()).filter(row => row.type === 'note')).toHaveLength(notesBefore + 2)
  })

  it('reads another workspace\'s board as missing', async () => {
    await expect(getBoard(w.deps, 'mia', 'acme', theirBoard)).rejects.toMatchObject({ _tag: 'BoardNotFound' })
    expect((await getBoard(w.deps, 'eve', 'evil', theirBoard)).cards.map(c => c.id)).toEqual([theirNote])
  })

  it('runs two workspaces\' batches at the same time without mixing their writes', async () => {
    const mine = await w.board()
    const batches = Array.from({ length: 12 }, (_, i) => {
      const own = i % 2 === 0
      const cards = [newCard('note', { boardId: own ? mine : theirBoard, x: i }), newCard('todo', { boardId: own ? mine : theirBoard, x: i })]
      return { own, cards, run: w.ops(own ? 'mia' : 'eve', own ? 'acme' : 'evil', cards.map(card => ({ _tag: 'create' as const, card })), `batch-conc-${i}`) }
    })

    await Promise.all(batches.map(b => b.run))

    const repository = createBoardRepository(w.db)
    for (const { own, cards } of batches) {
      for (const card of cards) {
        expect((await repository.find(own ? w.acme.id : w.evil.id, card.id))?.card.id).toBe(card.id)
        expect(await repository.find(own ? w.evil.id : w.acme.id, card.id)).toBeUndefined()
      }
    }
    expect((await getBoard(w.deps, 'mia', 'acme', mine)).cards).toHaveLength(12)
    expect((await getBoard(w.deps, 'eve', 'evil', theirBoard)).cards).toHaveLength(13)
  })
})

describe('projects (D3, D17, S6)', () => {
  const cascadeFixture = async () => {
    const launch = await w.board('mia', { projectId: w.launchId })
    const site = await w.board('mia', { projectId: w.siteId })
    const nested = await w.make(launch, 'board')
    const column = await w.make(nested.id, 'column')
    const child = await w.make(nested.id, 'note', { columnId: column.id })
    const inner = await w.make(nested.id, 'board')
    const deep = await w.make(inner.id, 'note')
    const trashedChild = await w.make(nested.id, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: trashedChild.id, rev: 1 }])
    const staying = await w.make(launch, 'note')
    return { launch, site, nested, column, child, inner, deep, trashedChild, staying }
  }

  it('gives every card its root board\'s project', async () => {
    const { launch, nested, column, child, inner, deep } = await cascadeFixture()

    for (const id of [launch, nested.id, column.id, child.id, inner.id, deep.id]) {
      expect(await projectOf(id)).toBe(w.launchId)
    }
    expect(await projectOf(await w.board())).toBeNull()
  })

  it('moving cards onto another top-level board rewrites the project of the whole subtree, the trash included', async () => {
    const { site, nested, column, child, inner, deep, trashedChild, staying } = await cascadeFixture()

    await w.ops('mia', 'acme', [{ _tag: 'move', id: nested.id, rev: 1, to: { boardId: site, columnId: null } }])

    for (const id of [nested.id, column.id, child.id, inner.id, deep.id, trashedChild.id]) {
      expect(await projectOf(id), id).toBe(w.siteId)
    }
    expect(await projectOf(staying.id)).toBe(w.launchId)
  })

  it('a card moved into a workspace-level board loses its project, and one moved the other way takes it', async () => {
    const plain = await w.board()
    const launch = await w.board('mia', { projectId: w.launchId })
    const note = await w.make(launch, 'note')
    const column = await w.make(plain, 'column')
    const inColumn = await w.make(plain, 'note', { columnId: column.id })

    await w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: 1, to: { boardId: plain, columnId: null } }])
    await w.ops('mia', 'acme', [{ _tag: 'move', id: column.id, rev: 1, to: { boardId: launch, columnId: null } }])

    expect(await projectOf(note.id)).toBeNull()
    expect(await projectOf(column.id)).toBe(w.launchId)
    expect(await projectOf(inColumn.id)).toBe(w.launchId)
  })

  it('after a cross-project move, deleting the old project keeps the moved cards (the trashed one too) and deleting the new one takes them', async () => {
    const { launch, site, nested, column, child, inner, deep, trashedChild, staying } = await cascadeFixture()
    await w.ops('mia', 'acme', [{ _tag: 'move', id: nested.id, rev: 1, to: { boardId: site, columnId: null } }])
    const projectDeps = {
      projects: createProjectRepository(w.db),
      updates: createProjectUpdateRepository(w.db),
      milestones: createProjectMilestoneRepository(w.db),
      workspaces: createWorkspaceRepository(w.db),
      events: { publish: () => {} }
    }
    const moved = [nested.id, column.id, child.id, inner.id, deep.id, trashedChild.id]
    const exists = async (ids: string[]) => Promise.all(ids.map(async id => (await w.stored(id)) !== undefined))

    await deleteProject(projectDeps, 'ana', 'acme', w.launchId)

    expect(await exists([launch, staying.id])).toEqual([false, false])
    expect(await exists([site, ...moved])).toEqual(Array(7).fill(true))

    await deleteProject(projectDeps, 'ana', 'acme', w.siteId)

    expect(await exists([site, ...moved])).toEqual(Array(7).fill(false))
  })
})

describe('delete and restore (S6)', () => {
  it('a restore puts a card back where it was, in its column and place', async () => {
    const board = await w.board()
    const col = await w.make(board, 'column')
    const note = await w.make(board, 'note', { columnId: col.id })
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])

    const result = await w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 2 }])

    expect(result.results).toEqual([{ id: note.id, rev: 3 }])
    expect(await w.get(note.id)).toMatchObject({ deletedAt: null, boardId: board, columnId: col.id, order: note.order })
    await expect(w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 3 }])).rejects.toMatchObject({ _tag: 'CardNotFound' })
  })

  it('deleting a board trashes its whole subtree as one item, and restoring it brings it back', async () => {
    const board = await w.board()
    const outer = await w.make(board, 'board')
    const inner = await w.make(outer.id, 'board')
    const deep = await w.make(inner.id, 'note')

    await w.ops('mia', 'acme', [{ _tag: 'delete', id: outer.id, rev: 1 }])

    expect((await w.get(deep.id)).deletedAt).toBeNull()
    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: deep.id, rev: 1, set: { x: 1 } }])).rejects.toMatchObject({ _tag: 'CardNotFound' })
    await expect(getBoard(w.deps, 'mia', 'acme', inner.id)).rejects.toMatchObject({ _tag: 'BoardNotFound' })

    await w.ops('mia', 'acme', [{ _tag: 'restore', id: outer.id, rev: 2 }])

    await w.ops('mia', 'acme', [{ _tag: 'update', id: deep.id, rev: 1, set: { x: 1 } }])
  })

  it('a card whose board is trashed is restored onto the nearest live board above, with its project', async () => {
    const top = await w.board('mia', { projectId: w.launchId })
    const first = await w.make(top, 'board')
    const second = await w.make(first.id, 'board')
    const note = await w.make(second.id, 'note', { x: 40, y: 50 })
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: second.id, rev: 1 }])

    await w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 2 }])

    expect(await w.get(note.id)).toMatchObject({ boardId: first.id, columnId: null, deletedAt: null, x: note.x, y: note.y })
    expect(await projectOf(note.id)).toBe(w.launchId)

    // Both boards in the trash: the next one up takes it.
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 3 }])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: first.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 4 }])
    expect((await w.get(note.id)).boardId).toBe(top)
  })

  it('a column child whose column is trashed is restored onto the board at the column\'s place', async () => {
    const board = await w.board()
    const col = await w.make(board, 'column', { x: 300, y: 300 })
    const note = await w.make(board, 'note', { columnId: col.id })
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: col.id, rev: 1 }])

    await w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 2 }])

    expect(await w.get(note.id)).toMatchObject({ boardId: board, columnId: null, x: col.x, y: col.y })
  })

  it('refuses to restore a card with no live board above it: 409 conflict, "Restore its board first"', async () => {
    const top = await w.board('mia')
    const note = await w.make(top, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: top, rev: 1 }])
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 2 }]))
      .rejects.toMatchObject({ _tag: 'Conflict', code: 'conflict', message: 'Restore its board first' })
    expect(await w.snapshot()).toEqual(before)

    await w.ops('mia', 'acme', [{ _tag: 'restore', id: top, rev: 2 }])
    await w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 2 }])
    expect(await w.get(note.id)).toMatchObject({ boardId: top, deletedAt: null })
  })

  it('a trashed top-level board is restored as a top-level board, in its own project, by any member', async () => {
    const top = await w.board('mia', { projectId: w.launchId })
    const note = await w.make(top, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: top, rev: 1 }])
    expect(await listBoards(w.deps, 'zed', 'acme')).toEqual([])

    await w.ops('zed', 'acme', [{ _tag: 'restore', id: top, rev: 2 }])

    expect(await w.get(top)).toMatchObject({ boardId: null, deletedAt: null, rev: 3 })
    expect(await projectOf(top)).toBe(w.launchId)
    expect((await listBoards(w.deps, 'zed', 'acme')).map(b => b.id)).toEqual([top])
    expect((await getBoard(w.deps, 'zed', 'acme', top)).cards.map(c => c.id)).toEqual([note.id])
  })

  it('restore with a stale rev is a conflict, and a card that is not in the trash is not found', async () => {
    const board = await w.board()
    const note = await w.make(board, 'note')

    await expect(w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 1 }])).rejects.toMatchObject({ _tag: 'CardNotFound' })
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])
    await expect(w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 1 }])).rejects.toMatchObject({ _tag: 'RevisionConflict' })
  })
})

describe('what a batch announces (D9)', () => {
  it('names the board a changed card sits on, and a board that is itself changed', async () => {
    const a = await w.board()
    const note = await w.make(a, 'note')
    const nested = await w.make(a, 'board')
    announced = []

    await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 1, set: { x: 4 } }])
    await w.ops('mia', 'acme', [{ _tag: 'update', id: nested.id, rev: 1, set: { content: { title: 'Renamed', icon: null } } }])

    expect(announced).toEqual([[w.acme.id, [a]], [w.acme.id, sorted(a, nested.id)]])
  })

  it('a move between boards names both, and a moved board is named too', async () => {
    const a = await w.board()
    const b = await w.board()
    const note = await w.make(a, 'note')
    const nested = await w.make(a, 'board')
    announced = []

    await w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: 1, to: { boardId: b, columnId: null } }])
    await w.ops('mia', 'acme', [{ _tag: 'move', id: nested.id, rev: 1, to: { boardId: b, columnId: null } }])

    expect(announced).toEqual([[w.acme.id, sorted(a, b)], [w.acme.id, sorted(a, b, nested.id)]])
  })

  it('a delete or restore names every board in the subtree, and a creation the board it lands on', async () => {
    const top = await w.board()
    const outer = await w.make(top, 'board')
    const inner = await w.make(outer.id, 'board')
    announced = []

    await w.ops('mia', 'acme', [{ _tag: 'delete', id: outer.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'restore', id: outer.id, rev: 2 }])
    await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: inner.id }) }])

    expect(announced).toEqual([
      [w.acme.id, sorted(top, outer.id, inner.id)],
      [w.acme.id, sorted(top, outer.id, inner.id)],
      [w.acme.id, [inner.id]]
    ])
  })

  it('says nothing for a rejected batch, a replay or an empty batch; creating a top-level board names its id', async () => {
    const created = await createBoard(w.deps, 'mia', 'acme')
    const note = await w.make(created.id as CardId, 'note')
    announced = []

    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 9, set: { x: 1 } }])).rejects.toBeDefined()
    await w.ops('mia', 'acme', [], 'batch-empty1')
    expect(announced).toEqual([])
    await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 1, set: { x: 1 } }], 'batch-0001')
    await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 1, set: { x: 1 } }], 'batch-0001')
    expect(announced).toEqual([[w.acme.id, [created.id]]])
    announced = []

    const another = await createBoard(w.deps, 'mia', 'acme', { projectId: w.launchId })

    expect(announced).toEqual([[w.acme.id, [another.id]]])
  })
})

describe('purge (S6)', () => {
  const purge = () => purgeBoards(w.deps)

  it('deletes cards trashed over 30 days ago with everything inside them, and keeps the rest', async () => {
    const top = await w.board()
    const board = await w.make(top, 'board')
    const nested = await w.make(board.id, 'board')
    const inside = await w.make(board.id, 'note')
    const deep = await w.make(nested.id, 'note')
    const column = await w.make(top, 'column')
    const inColumn = await w.make(top, 'note', { columnId: column.id })
    const old = await w.make(top, 'note')
    const recent = await w.make(top, 'note')
    const live = await w.make(top, 'note')
    const topOld = await w.board()
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: board.id, rev: 1 }, { _tag: 'delete', id: column.id, rev: 1 }, { _tag: 'delete', id: old.id, rev: 1 }, { _tag: 'delete', id: topOld, rev: 1 }])
    w.clock.now += 29 * DAY
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: recent.id, rev: 1 }])
    w.clock.now += 2 * DAY

    const purged = await purge()

    expect(purged.cards).toBeGreaterThan(0)
    const exists = (ids: string[]) => Promise.all(ids.map(async id => (await w.stored(id)) !== undefined))
    expect(await exists([board.id, nested.id, inside.id, deep.id, column.id, inColumn.id, old.id, topOld])).toEqual(Array(8).fill(false))
    expect(await exists([top, recent.id, live.id])).toEqual([true, true, true])
    // The trash that is left purges once it is old enough.
    w.clock.now += 29 * DAY
    await purge()
    expect(await exists([recent.id])).toEqual([false])
    expect(await exists([top, live.id])).toEqual([true, true])
  })

  it('purges every workspace\'s trash in one run', async () => {
    const mine = await w.board()
    const theirs = await w.board('eve', {}, 'evil')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: mine, rev: 1 }])
    await w.ops('eve', 'evil', [{ _tag: 'delete', id: theirs, rev: 1 }])
    w.clock.now += 31 * DAY

    await purge()

    expect(await w.snapshot()).toEqual([])
  })

  it('forgets applied batch ids after 24 hours and keeps newer ones', async () => {
    const board = await w.board()
    await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board }) }], 'batch-old01')
    w.clock.now += 25 * 3_600_000
    await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board }) }], 'batch-new01')
    w.clock.now += 3_600_000

    const purged = await purge()

    expect(purged.batches).toBe(1)
    expect((await w.db.select({ batchId: boardAppliedBatches.batchId }).from(boardAppliedBatches)).map(r => r.batchId)).toEqual(['batch-new01'])
  })

  it('waits for a batch being written, and holds writes off while it runs', async () => {
    const board = await w.board()
    const lock = <A, E, R>(workspaceId: string, effect: Effect.Effect<A, E, R>) => Effect.flatMap(BoardWriteLock, l => l.serialize(workspaceId, effect))
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const events: string[] = []

    const writing = run(w.deps, lock(w.acme.id, Effect.promise(() => held).pipe(Effect.tap(() => Effect.sync(() => events.push('write done'))))))
    const purging = purge().then(() => events.push('purged'))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(events).toEqual([])

    release()
    await Promise.all([writing, purging])
    expect(events).toEqual(['write done', 'purged'])
    // A write arriving during a purge waits for it; afterwards both work.
    await Promise.all([purge(), w.make(board, 'note')])
  })

  it('a restore racing the purge either wins or finds the card gone, never both', async () => {
    const board = await w.board()
    const note = await w.make(board, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])
    w.clock.now += 31 * DAY

    const [restore] = await Promise.allSettled([w.ops('mia', 'acme', [{ _tag: 'restore', id: note.id, rev: 2 }]), purge()])

    const stored = await w.stored(note.id)
    if (restore.status === 'fulfilled') {
      expect(stored?.card.deletedAt).toBeNull()
    } else {
      expect(restore.reason).toMatchObject({ _tag: 'CardNotFound' })
      expect(stored).toBeUndefined()
    }
  })
})

// Regression tests for the P1 verify/review findings (B1, B2, R3-001, R4-001, R1-001, R4-002).

const projectDepsOf = (world: BoardsWorld) => ({
  projects: createProjectRepository(world.db),
  updates: createProjectUpdateRepository(world.db),
  milestones: createProjectMilestoneRepository(world.db),
  workspaces: createWorkspaceRepository(world.db),
  events: { publish: () => {} }
})

describe('B1: a line carried along by a cross-project move takes the target project (S4, S6, D17)', () => {
  it('moving notes a and b with the line a→b from a Launch board to a Site board stores the line with Site, and it survives deleting Launch', async () => {
    const launch = await w.board('mia', { projectId: w.launchId })
    const site = await w.board('mia', { projectId: w.siteId })
    const a = await w.make(launch, 'note', { x: 0, y: 0 })
    const b = await w.make(launch, 'note', { x: 600, y: 0 })
    const line = newLine(launch, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id })
    await w.ops('mia', 'acme', [{ _tag: 'create', card: line }])

    await w.ops('mia', 'acme', [
      { _tag: 'move', id: a.id, rev: 1, to: { boardId: site, columnId: null } },
      { _tag: 'move', id: b.id, rev: 1, to: { boardId: site, columnId: null } }
    ])

    expect((await w.get(line.id)).boardId).toBe(site)
    expect(await projectOf(line.id)).toBe(w.siteId)

    await deleteProject(projectDepsOf(w), 'ana', 'acme', w.launchId)

    expect(await w.stored(line.id)).toBeDefined()
  })
})

describe('B2: one batch creating a card, over 100 others, then a board or column, and moving the card into it (S4)', () => {
  const fillers = (board: CardId) => Array.from({ length: 120 }, () => ({ _tag: 'create' as const, card: newCard('note', { boardId: board }) }))

  it('applies: E created on H, 120 filler notes, board B created on H, E moved into B (rev 0)', async () => {
    const h = await w.board()
    const e = newCard('note', { boardId: h })
    const b = newCard('board', { boardId: h })

    await w.ops('mia', 'acme', [
      { _tag: 'create', card: e },
      ...fillers(h),
      { _tag: 'create', card: b },
      { _tag: 'move', id: e.id, rev: 0, to: { boardId: b.id, columnId: null } }
    ])

    expect(await w.get(e.id)).toMatchObject({ boardId: b.id, rev: 1 })
    expect((await getBoard(w.deps, 'mia', 'acme', b.id)).cards.map(c => c.id)).toEqual([e.id])
  })

  it('applies: E created on H, 120 filler notes, column C created on H, E moved into C (rev 0)', async () => {
    const h = await w.board()
    const e = newCard('note', { boardId: h })
    const c = newCard('column', { boardId: h })

    await w.ops('mia', 'acme', [
      { _tag: 'create', card: e },
      ...fillers(h),
      { _tag: 'create', card: c },
      { _tag: 'move', id: e.id, rev: 0, to: { boardId: h, columnId: c.id } }
    ])

    expect(await w.get(e.id)).toMatchObject({ boardId: h, columnId: c.id, rev: 1 })
  })
})

describe('R3-001: a trashed column restored onto the nearest live board takes its children along (S6)', () => {
  it('the column\'s children move to the live board and show in its view under the column', async () => {
    const top = await w.board()
    const nested = await w.make(top, 'board')
    const column = await w.make(nested.id, 'column')
    const child = await w.make(nested.id, 'note', { columnId: column.id })
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: column.id, rev: 1 }])
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: nested.id, rev: 1 }])

    await w.ops('mia', 'acme', [{ _tag: 'restore', id: column.id, rev: 2 }])

    expect(await w.get(column.id)).toMatchObject({ boardId: top, deletedAt: null })
    expect(await w.get(child.id)).toMatchObject({ boardId: top, columnId: column.id })
    const view = await getBoard(w.deps, 'mia', 'acme', top)
    expect(view.cards.find(c => c.id === child.id)).toMatchObject({ columnId: column.id })
  })
})

describe('R4-001: a client-supplied column order that is not a valid order key (S4)', () => {
  it('a create into a column with order "a0" (trailing zero) is refused with InvalidOp, writing nothing', async () => {
    const board = await w.board()
    const column = await w.make(board, 'column')
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board, columnId: column.id, order: 'a0' }) }]))
      .rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
  })

  it('a move into a column with order "a0" (trailing zero) is refused with InvalidOp', async () => {
    const board = await w.board()
    const column = await w.make(board, 'column')
    const note = await w.make(board, 'note')

    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: 1, to: { boardId: board, columnId: column.id, order: 'a0' } }]))
      .rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('a create with order "a0" does not break later appends to that column', async () => {
    const board = await w.board()
    const column = await w.make(board, 'column')
    await w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board, columnId: column.id, order: 'a0' }) }]).catch(() => undefined)

    const appended = newCard('note', { boardId: board, columnId: column.id })
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: appended }])).resolves.toBeDefined()
  })

  it('a move with order "a0" does not break later appends to that column', async () => {
    const board = await w.board()
    const column = await w.make(board, 'column')
    const note = await w.make(board, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: 1, to: { boardId: board, columnId: column.id, order: 'a0' } }]).catch(() => undefined)

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board, columnId: column.id }) }])).resolves.toBeDefined()
  })
})

describe('R1-001: stored content and fields have size bounds (D14 style)', () => {
  const huge = (n: number) => 'x'.repeat(n)
  const refused = async (op: Parameters<BoardsWorld['ops']>[2][number]) => {
    const before = await w.snapshot()
    await expect(w.ops('mia', 'acme', [op])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
  }

  it('refuses a note whose doc JSON is over 1 000 000 chars serialized, though its plain text is short (bloat in attrs)', async () => {
    const board = await w.board()
    const note = await w.make(board, 'note')
    const doc = { type: 'doc', content: [{ type: 'paragraph', attrs: { junk: huge(1_000_001) }, content: [{ type: 'text', text: 'hi' }] }] }
    expect(JSON.stringify(doc).length).toBeGreaterThan(1_000_000)

    await refused({ _tag: 'update', id: note.id, rev: 1, set: { content: { doc } } })
  })

  it('refuses a note whose doc JSON is over 1 000 000 chars serialized through a link mark href, though its plain text is short', async () => {
    const board = await w.board()
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi', marks: [{ type: 'link', attrs: { href: `https://example.com/${huge(1_000_001)}` } }] }] }] }

    await refused({ _tag: 'create', card: newCard('note', { boardId: board, content: { doc } as never }) })
  })

  it('refuses a board title over 500 chars', async () => {
    const board = await w.board()
    await refused({ _tag: 'create', card: newCard('board', { boardId: board, content: { title: huge(501) } }) })
  })

  it('refuses a column title over 500 chars', async () => {
    const board = await w.board()
    await refused({ _tag: 'create', card: newCard('column', { boardId: board, content: { title: huge(501) } }) })
  })

  it('refuses a todo title over 500 chars', async () => {
    const board = await w.board()
    await refused({ _tag: 'create', card: newCard('todo', { boardId: board, content: { title: huge(501) } }) })
  })

  it('refuses a todo item text over 2 000 chars', async () => {
    const board = await w.board()
    await refused({ _tag: 'create', card: newCard('todo', { boardId: board, content: { items: [{ id: 'i1', text: huge(2_001), done: false }] } }) })
  })

  it('refuses a card color over 32 chars, on create and on update', async () => {
    const board = await w.board()
    const note = await w.make(board, 'note')
    await refused({ _tag: 'create', card: { ...newCard('note', { boardId: board }), color: huge(33) } })
    await refused({ _tag: 'update', id: note.id, rev: 1, set: { color: huge(33) } })
  })

  it('refuses a column order key over 256 chars, on create and on move', async () => {
    const board = await w.board()
    const column = await w.make(board, 'column')
    const note = await w.make(board, 'note')
    await refused({ _tag: 'create', card: newCard('note', { boardId: board, columnId: column.id, order: 'a'.repeat(257) }) })
    await refused({ _tag: 'move', id: note.id, rev: 1, to: { boardId: board, columnId: column.id, order: 'a'.repeat(257) } })
  })

  it('refuses a board icon over 64 chars and a todo item id over 64 chars', async () => {
    const board = await w.board()
    await refused({ _tag: 'create', card: newCard('board', { boardId: board, content: { title: 'B', icon: huge(65) } }) })
    await refused({ _tag: 'create', card: newCard('todo', { boardId: board, content: { items: [{ id: huge(65), text: 'x', done: false }] } }) })
  })

  it('accepts the caps themselves: titles of 500, todo item text of 2 000, color of 32 chars', async () => {
    const board = await w.board()
    await w.ops('mia', 'acme', [
      { _tag: 'create', card: newCard('board', { boardId: board, content: { title: huge(500) } }) },
      { _tag: 'create', card: newCard('column', { boardId: board, content: { title: huge(500) } }) },
      { _tag: 'create', card: { ...newCard('todo', { boardId: board, content: { title: huge(500), items: [{ id: 'i1', text: huge(2_000), done: false }] } }), color: huge(32) } }
    ])
  })
})

describe('R4-002: a foreign-key failure at commit is answered for what is really missing', () => {
  it('the actor\'s user row deleted mid-request is not answered as CardNotFound naming an unrelated card', async () => {
    const board = await w.board()
    const real = createWorkspaceRepository(w.db)
    // Deterministic "mid-request": the membership check passes, then the actor's account goes.
    const workspaces = { ...real, findMembership: async (slug: string, userId: string) => {
      const membership = await real.findMembership(slug, userId)
      await w.db.delete(users).where(eq(users.id, userId))
      return membership
    } }
    const deps = { ...w.deps, workspaces }
    const first = newCard('note', { boardId: board })

    const failure = await applyBoardOps(deps, 'zed', 'acme', { ops: [{ _tag: 'create', card: first }, { _tag: 'create', card: newCard('note', { boardId: board }) }] })
      .catch((error: unknown) => error)

    expect(await w.stored(first.id)).toBeUndefined()
    expect(failure).toMatchObject({ _tag: 'NotFound', message: 'Workspace not found' })
  })
})
