import { beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaces } from '#layers/workspace/server/db/schema'
import type { Card } from '../../shared/card'
import type { CardId } from '../../shared/ids'
import { boardCards } from '../db/schema'
import { createBoardRepository } from './board-repository'
import { liveness, makeBoardStores } from './card-store'

// R4-002: what the store answers when the commit hits a foreign-key failure.

let db: Db

const TOP = '01a00000-0000-7000-8000-000000000001' as CardId
const MISSING_BOARD = '01a00000-0000-7000-8000-0000000000ff' as CardId

const note = (id: string, boardId: CardId): Card => ({
  id: id as CardId,
  type: 'note',
  boardId,
  columnId: null,
  order: '',
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  z: 0,
  color: null,
  content: { doc: { type: 'doc', content: [{ type: 'paragraph' }] }, markdown: '', text: '' },
  rev: 1,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null
})

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values({ id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
  await db.insert(workspaces).values({ id: 'w', name: 'Acme', slug: 'acme' })
  await db.insert(boardCards).values({
    id: TOP, workspaceId: 'w', projectId: null, boardId: null, columnId: null, createdBy: 'ana', type: 'board',
    x: 0, y: 0, w: 1, h: 1, z: 0, content: { title: 'Top', icon: null }, rev: 1, createdAt: 1, updatedAt: 1
  })
})

const commitFailure = (actorId: string, cards: ReadonlyArray<Card>) => {
  const { cards: store } = makeBoardStores(createBoardRepository(db), 'w', actorId)
  return Effect.runPromise(Effect.flip(store.transaction(Effect.forEach(cards, card => store.put(card), { discard: true }))))
}

describe('R4-002: a foreign-key failure in the commit', () => {
  it('when the missing thing is a board, CardNotFound names that board, not the batch\'s first write', async () => {
    const unrelated = note('01a00000-0000-7000-8000-000000000002', TOP)
    const orphan = note('01a00000-0000-7000-8000-000000000003', MISSING_BOARD)

    const failure = await commitFailure('ana', [unrelated, orphan])

    expect(failure).toMatchObject({ _tag: 'CardNotFound', id: MISSING_BOARD })
  })

  it('when the actor\'s user row is gone (created_by FK), it is not answered as CardNotFound naming a card of the batch', async () => {
    const first = note('01a00000-0000-7000-8000-000000000004', TOP)

    const failure = await commitFailure('ghost-user', [first]).catch((defect: unknown) => defect)

    expect(failure).toMatchObject({ _tag: 'NotFound', message: 'Workspace not found' })
  })
})

describe('liveness (D14, review R3-001)', () => {
  const at = (id: string, boardId: string | null, deletedAt: number | null = null) => ({ ...note(id, boardId as CardId), deletedAt })
  const judge = (cards: ReadonlyArray<Card>) => {
    const byId = new Map(cards.map(c => [c.id as string, c]))
    let finds = 0
    const isLive = liveness(id => Effect.sync(() => {
      finds++
      return byId.get(id)
    }))
    return { isLive: (id: string) => Effect.runSync(isLive(id)), finds: () => finds }
  }

  it('judges a card by every card above it, and looks each one up once', () => {
    const { isLive, finds } = judge([at('top', null), at('mid', 'top'), at('low', 'mid'), at('bin', 'top', 3), at('in-bin', 'bin')])
    expect([isLive('low'), isLive('mid'), isLive('in-bin'), isLive('bin'), isLive('gone')]).toEqual([true, true, false, false, false])
    expect(finds()).toBe(6)
  })

  it('judges every card in a loop of boards, and every card leading into it, not live whatever the start', () => {
    const cards = [at('a', 'b'), at('b', 'c'), at('c', 'a'), at('in', 'a')]
    for (const start of ['a', 'b', 'c', 'in']) {
      const { isLive } = judge(cards)
      expect([start, ...['a', 'b', 'c', 'in'].filter(id => id !== start)].map(isLive)).toEqual([false, false, false, false])
    }
  })
})

describe('countLive in a batch (D14, verify B1)', () => {
  const BIG = '01a00000-0000-7000-8000-0000000000b1' as CardId
  const MANY = 300
  const seed = async (bigTrashed: boolean) => {
    await db.insert(boardCards).values({
      id: BIG, workspaceId: 'w', projectId: null, boardId: TOP, columnId: null, createdBy: 'ana', type: 'board',
      x: 0, y: 0, w: 1, h: 1, z: 0, content: { title: 'Big', icon: null }, rev: 1, createdAt: 1, updatedAt: 1, deletedAt: bigTrashed ? 5 : null
    })
    const rows = Array.from({ length: MANY }, (_, i) => {
      const { content, ...card } = note(`01a00000-0000-7000-8000-1${String(i).padStart(11, '0')}`, BIG)
      return { ...card, content, workspaceId: 'w', projectId: null, createdBy: 'ana', order: '' }
    })
    for (let i = 0; i < rows.length; i += 100) {
      await db.insert(boardCards).values(rows.slice(i, i + 100))
    }
  }
  /** The live count the batch `puts` would leave, and how many single-card lookups it took. */
  const countAfter = async (puts: (find: (id: string) => Promise<Card>) => Promise<ReadonlyArray<Card>>) => {
    const repository = createBoardRepository(db)
    let finds = 0
    const counted = { ...repository, find: (workspaceId: string, id: string) => {
      finds++
      return repository.find(workspaceId, id)
    } }
    const cards = await puts(async id => (await repository.find('w', id))!.card)
    const { cards: store } = makeBoardStores(counted, 'w', 'ana')
    finds = 0
    const total = await Effect.runPromise(Effect.orDie(store.transaction(Effect.gen(function* () {
      for (const card of cards) {
        yield* store.put(card)
      }
      const before = finds
      const live = yield* store.countLive()
      return { live, lookups: finds - before }
    }))))
    return total
  }

  it('looks up a few cards, not every card under a board the batch only renames', async () => {
    await seed(false)
    const result = await countAfter(async find => [
      { ...await find(TOP), content: { title: 'Renamed', icon: null } } as Card,
      note('01a00000-0000-7000-8000-0000000000c1', TOP)
    ])
    expect(result.live).toBe(MANY + 3)
    expect(result.lookups).toBeLessThan(10)
  })

  it('counts a restored board\'s cards back in without looking each one up', async () => {
    await seed(true)
    const result = await countAfter(async find => [{ ...await find(BIG), deletedAt: null } as Card])
    expect(result.live).toBe(MANY + 2)
    expect(result.lookups).toBeLessThan(10)
  })

  it('counts a trashed board\'s cards out', async () => {
    await seed(false)
    const result = await countAfter(async find => [{ ...await find(BIG), deletedAt: 9 } as Card])
    expect(result.live).toBe(1)
  })
})
