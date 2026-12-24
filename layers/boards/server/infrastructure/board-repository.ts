import { and, asc, count, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { boardAppliedBatches, boardCards } from '../db/schema'
import type { Card } from '../../shared/card'
import type { BoardSummary } from '../../shared/domain'
import type { OpsResult } from '../../shared/ops'
import type { BoardRepository, CardWrite, StoredCard } from '../domain/ports'

type Row = typeof boardCards.$inferSelect

const toStored = (row: Row): StoredCard => ({
  card: {
    id: row.id,
    type: row.type,
    boardId: row.boardId,
    columnId: row.columnId,
    order: row.sortKey,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    z: row.z,
    color: row.color,
    content: row.content,
    rev: row.rev,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt
  } as Card,
  projectId: row.projectId,
  createdBy: row.createdBy
})

/** The columns a card's save writes: everything but its id, workspace, type and creator, which never change. */
const changing = ({ card, projectId }: StoredCard) => ({
  projectId,
  boardId: card.boardId,
  columnId: card.columnId,
  sortKey: card.order,
  x: card.x,
  y: card.y,
  w: card.w,
  h: card.h,
  z: card.z,
  color: card.color,
  content: card.content,
  rev: card.rev,
  updatedAt: card.updatedAt,
  deletedAt: card.deletedAt
})

const toInsert = (workspaceId: string, row: StoredCard): typeof boardCards.$inferInsert => ({
  id: row.card.id,
  workspaceId,
  type: row.card.type,
  createdBy: row.createdBy,
  createdAt: row.card.createdAt,
  ...changing(row)
})

const errorText = (error: unknown) =>
  error instanceof Error ? `${error.message} ${(error.cause as Error | undefined)?.message ?? ''}` : String(error)

/** Rows per INSERT, well under SQLite's limit on bound variables. */
const INSERT_CHUNK = 100

export function createBoardRepository(db: Db): BoardRepository {
  const inWorkspace = (workspaceId: string, ...conditions: Array<SQL | undefined>) => and(eq(boardCards.workspaceId, workspaceId), ...conditions)

  return {
    async find(workspaceId, id) {
      const [row] = await db.select().from(boardCards).where(inWorkspace(workspaceId, eq(boardCards.id, id))).limit(1)
      return row && toStored(row)
    },

    async listByBoard(workspaceId, boardId) {
      return (await db.select().from(boardCards).where(inWorkspace(workspaceId, eq(boardCards.boardId, boardId)))).map(toStored)
    },

    async listByColumn(workspaceId, columnId) {
      return (await db.select().from(boardCards).where(inWorkspace(workspaceId, eq(boardCards.columnId, columnId)))).map(toStored)
    },

    async listTrashed(workspaceId) {
      return (await db.select().from(boardCards).where(inWorkspace(workspaceId, isNotNull(boardCards.deletedAt)))).map(toStored)
    },

    async countLive(workspaceId) {
      const [row] = await db.select({ total: count() }).from(boardCards).where(inWorkspace(workspaceId, isNull(boardCards.deletedAt)))
      return row?.total ?? 0
    },

    async listTopLevel(workspaceId, { projectId }) {
      const rows = await db.select().from(boardCards).where(inWorkspace(
        workspaceId,
        isNull(boardCards.boardId),
        eq(boardCards.type, 'board'),
        isNull(boardCards.deletedAt),
        projectId === undefined ? undefined : projectId === null ? isNull(boardCards.projectId) : eq(boardCards.projectId, projectId)
      )).orderBy(asc(boardCards.id))
      const summaries = rows.map((row): BoardSummary => {
        const content = row.content as { title: string, icon: string | null }
        return { id: row.id, title: content.title, icon: content.icon, projectId: row.projectId, createdBy: row.createdBy, createdAt: row.createdAt, updatedAt: row.updatedAt }
      })
      return summaries.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || (a.id < b.id ? -1 : 1))
    },

    async findBatch(workspaceId, actorId, batchId) {
      const [row] = await db.select({ result: boardAppliedBatches.result, opsHash: boardAppliedBatches.opsHash }).from(boardAppliedBatches)
        .where(and(eq(boardAppliedBatches.workspaceId, workspaceId), eq(boardAppliedBatches.actorId, actorId), eq(boardAppliedBatches.batchId, batchId)))
        .limit(1)
      return row && { result: row.result as OpsResult, opsHash: row.opsHash }
    },

    async commit(workspaceId, writes: CardWrite[], batch) {
      // New cards first, parents before children (the order they were first put in), so
      // the self-references hold at each statement; then the changes to the others.
      const inserts = writes.filter(w => w.isNew).map(w => toInsert(workspaceId, w.row))
      const statements: Array<BatchItem<'sqlite'>> = []
      for (let i = 0; i < inserts.length; i += INSERT_CHUNK) {
        statements.push(db.insert(boardCards).values(inserts.slice(i, i + INSERT_CHUNK)))
      }
      for (const { row } of writes.filter(w => !w.isNew)) {
        statements.push(db.update(boardCards).set(changing(row)).where(inWorkspace(workspaceId, eq(boardCards.id, row.card.id))))
      }
      if (batch) {
        statements.push(db.insert(boardAppliedBatches).values({
          workspaceId, actorId: batch.actorId, batchId: batch.batchId, opsHash: batch.opsHash, result: batch.result, appliedAt: batch.appliedAt
        }))
      }
      if (statements.length === 0) {
        return 'ok'
      }
      try {
        await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])
        return 'ok'
      } catch (error) {
        const text = errorText(error)
        if (/UNIQUE constraint failed: board_cards\.id/i.test(text)) {
          // Another workspace holds one of the new ids (or took it just now).
          const taken = await db.select({ id: boardCards.id }).from(boardCards).where(inArray(boardCards.id, inserts.map(row => row.id)))
          return { conflict: taken[0]?.id ?? inserts[0]!.id }
        }
        if (/FOREIGN KEY constraint failed/i.test(text)) {
          return 'gone'
        }
        throw error
      }
    },

    async purgeTrashedBefore(cutoff) {
      // The self-references delete what is inside a trashed card with it.
      const result = await db.delete(boardCards).where(and(isNotNull(boardCards.deletedAt), lt(boardCards.deletedAt, cutoff)))
      return result.rowsAffected
    },

    async pruneBatchesBefore(cutoff) {
      const result = await db.delete(boardAppliedBatches).where(lt(boardAppliedBatches.appliedAt, cutoff))
      return result.rowsAffected
    }
  }
}
