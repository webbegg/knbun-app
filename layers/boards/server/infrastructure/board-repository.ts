import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { boardAppliedBatches, boardCards } from '../db/schema'
import { plainTextOf } from '../../shared/card'
import type { Card, CardType } from '../../shared/card'
import type { BoardSummary } from '../../shared/domain'
import type { OpsResult } from '../../shared/ops'
import type { BoardRepository, CardWrite, CommitOutcome, StoredCard } from '../domain/ports'

/** `query` for a SQL `LIKE … ESCAPE '\'` that matches it anywhere, `%` and `_` literally. */
const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, char => `\\${char}`)}%`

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

/**
 * The columns a card's save writes: everything but its id, workspace, type and creator, which
 * never change; plus what search and backlinks read (D5).
 */
const changing = ({ card, projectId }: StoredCard) => ({
  searchText: plainTextOf(card),
  refKind: card.type === 'ref' ? card.content.kind : null,
  refId: card.type === 'ref' ? card.content.targetId : null,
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

/** Ids per lookup, under the same limit. */
const LOOKUP_CHUNK = 500

/**
 * The rows in an order where every board and column a row points at, when it is in the same
 * list, comes before it: chunked inserts then never reference a row of a later statement.
 */
const parentsFirst = (rows: ReadonlyArray<typeof boardCards.$inferInsert>) => {
  const byId = new Map(rows.map(row => [row.id, row]))
  const ordered: Array<typeof boardCards.$inferInsert> = []
  const seen = new Set<string>()
  const visit = (row: typeof boardCards.$inferInsert) => {
    if (seen.has(row.id)) {
      return
    }
    seen.add(row.id)
    for (const parent of [row.boardId, row.columnId]) {
      const found = parent ? byId.get(parent) : undefined
      if (found) {
        visit(found)
      }
    }
    ordered.push(row)
  }
  rows.forEach(visit)
  return ordered
}

/**
 * A subquery: the ids of the workspace's cards that are not live (D14), the trashed ones and
 * everything under them through boards and columns. Each step down looks up the children of
 * one dead card through the `(workspace_id, board_id)` and `(workspace_id, column_id)` indexes
 * (review R4-001): CROSS JOIN keeps `dead` the outer loop, else SQLite may scan the workspace's
 * cards for every dead one.
 */
export const deadCardIds = (workspaceId: string) => sql`
  WITH RECURSIVE dead(id) AS (
    SELECT id FROM board_cards WHERE workspace_id = ${workspaceId} AND deleted_at IS NOT NULL
    UNION
    SELECT c.id FROM dead d CROSS JOIN board_cards c INDEXED BY board_cards_workspace_board_idx WHERE c.workspace_id = ${workspaceId} AND c.board_id = d.id
    UNION
    SELECT c.id FROM dead d CROSS JOIN board_cards c INDEXED BY board_cards_workspace_column_idx WHERE c.workspace_id = ${workspaceId} AND c.column_id = d.id
  )
  SELECT id FROM dead`

export function createBoardRepository(db: Db): BoardRepository {
  const inWorkspace = (workspaceId: string, ...conditions: Array<SQL | undefined>) => and(eq(boardCards.workspaceId, workspaceId), ...conditions)

  /** Live cards (D14): neither they nor a board or column above them in the trash. */
  const live = (workspaceId: string) => and(isNull(boardCards.deletedAt), sql`${boardCards.id} NOT IN (${deadCardIds(workspaceId)})`)

  /** Which of these card ids exist (in any workspace: the foreign keys are global). */
  const existing = async (ids: ReadonlyArray<string>) => {
    const found = new Set<string>()
    for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
      for (const row of await db.select({ id: boardCards.id }).from(boardCards).where(inArray(boardCards.id, ids.slice(i, i + LOOKUP_CHUNK)))) {
        found.add(row.id)
      }
    }
    return found
  }

  /**
   * A commit hit a foreign key and nothing was saved: find what is missing. A board or column
   * the batch points at (and does not create itself) first, then the acting member's account;
   * otherwise something else it points at (a project).
   */
  const whatIsGone = async (writes: ReadonlyArray<CardWrite>, actorId: string | undefined): Promise<CommitOutcome> => {
    const created = new Set(writes.filter(w => w.isNew).map(w => w.row.card.id))
    const wanted = writes.flatMap(w => [w.row.card.boardId, w.row.card.columnId])
      .flatMap((id): Array<string> => (id !== null && !created.has(id) ? [id] : []))
    const present = await existing([...new Set(wanted)])
    const missing = wanted.find(id => !present.has(id))
    if (missing !== undefined) {
      return { missing }
    }
    const makers = new Set([...(actorId === undefined ? [] : [actorId]), ...writes.filter(w => w.isNew && w.row.createdBy !== null).map(w => w.row.createdBy!)])
    for (const maker of makers) {
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, maker)).limit(1)
      if (!row) {
        return 'actorGone'
      }
    }
    return 'gone'
  }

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
      const [row] = await db.select({ total: count() }).from(boardCards).where(inWorkspace(workspaceId, live(workspaceId)))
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

    async searchCards(workspaceId, query, limit) {
      const rows = await db.select({ id: boardCards.id, type: boardCards.type, boardId: boardCards.boardId, text: boardCards.searchText, updatedAt: boardCards.updatedAt })
        .from(boardCards)
        .where(inWorkspace(
          workspaceId,
          live(workspaceId),
          sql`${boardCards.searchText} LIKE ${likePattern(query)} ESCAPE '\\'`
        ))
        .orderBy(desc(boardCards.updatedAt), asc(boardCards.id))
        .limit(limit)
      return rows.map(row => ({ id: row.id, type: row.type as CardType, boardId: row.boardId, text: row.text, updatedAt: row.updatedAt }))
    },

    async backlinks(workspaceId, kind, targetId) {
      const refs = await db.selectDistinct({ boardId: boardCards.boardId }).from(boardCards).where(inWorkspace(
        workspaceId,
        eq(boardCards.refKind, kind),
        eq(boardCards.refId, targetId),
        live(workspaceId)
      ))
      const ids = refs.flatMap(row => (row.boardId === null ? [] : [row.boardId]))
      if (ids.length === 0) {
        return []
      }
      const boards = await db.select({ id: boardCards.id, content: boardCards.content }).from(boardCards).where(inWorkspace(workspaceId, inArray(boardCards.id, ids)))
      return boards.map(row => ({ id: row.id, title: (row.content as { title: string }).title }))
        .sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || (a.id < b.id ? -1 : 1))
    },

    async findBatch(workspaceId, actorId, batchId) {
      const [row] = await db.select({ result: boardAppliedBatches.result, opsHash: boardAppliedBatches.opsHash }).from(boardAppliedBatches)
        .where(and(eq(boardAppliedBatches.workspaceId, workspaceId), eq(boardAppliedBatches.actorId, actorId), eq(boardAppliedBatches.batchId, batchId)))
        .limit(1)
      return row && { result: row.result as OpsResult, opsHash: row.opsHash }
    },

    async commit(workspaceId, writes: CardWrite[], batch) {
      // New cards first, every board and column before the cards that point at it (whatever
      // the order they were put in), so the self-references hold at each statement; then the
      // changes to the others.
      const inserts = parentsFirst(writes.filter(w => w.isNew).map(w => toInsert(workspaceId, w.row)))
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
          return await whatIsGone(writes, batch?.actorId)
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
