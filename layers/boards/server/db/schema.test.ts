import { beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { projects, workspaces } from '#layers/workspace/server/db/schema'
import { boardAppliedBatches, boardCards } from './schema'

let db: Db

const card = (id: string, over: Partial<typeof boardCards.$inferInsert> = {}): typeof boardCards.$inferInsert => ({
  id, workspaceId: 'w', projectId: 'p', boardId: null, columnId: null, createdBy: 'ana', type: 'note',
  x: 0, y: 0, w: 10, h: 10, z: 0, content: {}, rev: 1, createdAt: 1, updatedAt: 1, ...over
})

const ids = async () => (await db.select({ id: boardCards.id }).from(boardCards).orderBy(boardCards.id)).map(row => row.id)

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values({ id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
  await db.insert(workspaces).values([{ id: 'w', name: 'Acme', slug: 'acme' }, { id: 'w2', name: 'Other', slug: 'other' }])
  await db.insert(projects).values([
    { id: 'p', workspaceId: 'w', name: 'Launch', nameKey: 'launch', status: 'planned' },
    { id: 'q', workspaceId: 'w', name: 'Later', nameKey: 'later', status: 'planned' }
  ])
})

describe('board tables', () => {
  it('exist', async () => {
    const names = (await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)).map(row => row.name)

    expect(names).toEqual(expect.arrayContaining(['board_cards', 'board_applied_batches']))
  })

  it('deleting a project deletes the cards under its boards, and only those', async () => {
    await db.insert(boardCards).values([
      card('a', { type: 'board' }),
      card('a1', { boardId: 'a' }),
      card('b', { type: 'board', projectId: 'q' }),
      card('c', { type: 'board', projectId: null })
    ])

    await db.delete(projects).where(eq(projects.id, 'p'))

    expect(await ids()).toEqual(['b', 'c'])
  })

  it('deleting a workspace deletes its cards and applied batches', async () => {
    await db.insert(boardCards).values([card('a', { type: 'board' }), card('x', { workspaceId: 'w2', projectId: null, type: 'board' })])
    await db.insert(boardAppliedBatches).values({ workspaceId: 'w', actorId: 'ana', batchId: 'batch-0001', opsHash: 'h', result: { results: [] }, appliedAt: 1 })

    await db.delete(workspaces).where(eq(workspaces.id, 'w'))

    expect(await ids()).toEqual(['x'])
    expect(await db.select().from(boardAppliedBatches)).toEqual([])
  })

  it('deleting a board deletes its cards, nested boards and column children', async () => {
    await db.insert(boardCards).values([
      card('a', { type: 'board' }),
      card('a-inner', { type: 'board', boardId: 'a' }),
      card('a-deep', { boardId: 'a-inner' }),
      card('a-col', { type: 'column', boardId: 'a' }),
      card('a-child', { boardId: 'a', columnId: 'a-col' }),
      card('keep', { type: 'board' })
    ])

    await db.delete(boardCards).where(eq(boardCards.id, 'a'))

    expect(await ids()).toEqual(['keep'])
  })

  it('deleting a column deletes the cards in it and no others on the board', async () => {
    await db.insert(boardCards).values([
      card('a', { type: 'board' }),
      card('col', { type: 'column', boardId: 'a' }),
      card('in', { boardId: 'a', columnId: 'col' }),
      card('beside', { boardId: 'a' })
    ])

    await db.delete(boardCards).where(eq(boardCards.id, 'col'))

    expect(await ids()).toEqual(['a', 'beside'])
  })

  it('a card id is unique over all workspaces', async () => {
    await db.insert(boardCards).values(card('a', { type: 'board' }))

    await expect(db.insert(boardCards).values(card('a', { workspaceId: 'w2', projectId: null, type: 'board' })))
      .rejects.toMatchObject({ cause: { message: expect.stringMatching(/UNIQUE constraint failed: board_cards.id/) } })
  })

  it('deleting the creator keeps the card with no creator', async () => {
    await db.insert(boardCards).values(card('a', { type: 'board' }))

    await db.delete(users).where(eq(users.id, 'ana'))

    expect(await db.select({ createdBy: boardCards.createdBy }).from(boardCards)).toEqual([{ createdBy: null }])
  })

  it('an applied batch is keyed by workspace, member and batch id', async () => {
    await db.insert(users).values({ id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' })
    const batch = (workspaceId: string, actorId: string) => ({ workspaceId, actorId, batchId: 'batch-0001', opsHash: 'h', result: { results: [] }, appliedAt: 1 })

    await db.insert(boardAppliedBatches).values([batch('w', 'ana'), batch('w', 'mia'), batch('w2', 'ana')])

    await expect(db.insert(boardAppliedBatches).values(batch('w', 'ana'))).rejects.toBeDefined()
  })
})
