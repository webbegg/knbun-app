import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { createProjectUpdateRepository } from '#layers/projects/server/infrastructure/project-update-repository'
import { createProjectMilestoneRepository } from '#layers/projects/server/infrastructure/project-milestone-repository'
import { createProject } from '#layers/projects/server/usecases/testing'
import type { ProjectDeps } from '#layers/projects/server/usecases/testing'
import type { Card, CardType } from '../../shared/card'
import { newCard } from '../../shared/defaults'
import type { NewCardOptions } from '../../shared/defaults'
import type { CardId } from '../../shared/ids'
import type { Op } from '../../shared/ops'
import { boardCards } from '../db/schema'
import { createBoardRepository } from '../infrastructure/board-repository'
import { applyBoardOps, createBoard } from './testing'
import type { BoardDeps } from './testing'

/**
 * A test world: Acme (ana owner, bob admin, mia and zed members) with two projects, and Evil (eve owner)
 * with one, over a fresh migrated database. Cards are made and read through the real use-cases
 * and repository.
 */
export async function boardsWorld(over: Partial<BoardDeps> = {}) {
  const db: Db = await createTestDb()
  const clock = { now: Date.UTC(2026, 11, 13, 9) }
  const deps: BoardDeps = {
    db,
    projects: createProjectRepository(db),
    workspaces: createWorkspaceRepository(db),
    now: () => clock.now,
    ...over
  }
  const projectDeps: ProjectDeps = {
    projects: createProjectRepository(db),
    updates: createProjectUpdateRepository(db),
    milestones: createProjectMilestoneRepository(db),
    workspaces: createWorkspaceRepository(db),
    events: { publish: () => {} }
  }
  await db.insert(users).values(['ana', 'bob', 'mia', 'zed', 'eve'].map(id => ({ id, email: `${id}@example.com`, name: id, passwordHash: 'x' })))
  const { workspace: acme } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
  const { workspace: evil } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
  await db.insert(workspaceMembers).values([
    { workspaceId: acme.id, userId: 'bob', role: 'admin' },
    { workspaceId: acme.id, userId: 'mia', role: 'member' },
    { workspaceId: acme.id, userId: 'zed', role: 'member' }
  ])
  const launchId = (await createProject(projectDeps, 'ana', 'acme', { name: 'Launch' })).id
  const siteId = (await createProject(projectDeps, 'ana', 'acme', { name: 'Site' })).id
  const evilProjectId = (await createProject(projectDeps, 'eve', 'evil', { name: 'Plot' })).id

  /** The stored card (any workspace), or undefined. */
  const stored = async (id: string) => {
    const [row] = await db.select({ workspaceId: boardCards.workspaceId }).from(boardCards).where(eq(boardCards.id, id))
    return row && await createBoardRepository(db).find(row.workspaceId, id)
  }
  const get = async (id: string): Promise<Card> => {
    const row = await stored(id)
    if (!row) {
      throw new Error(`no card ${id}`)
    }
    return row.card
  }
  /** Every row of the table, to show a rejected batch changed nothing. */
  const snapshot = () => db.select().from(boardCards).orderBy(boardCards.id)

  const ops = (actor: string, slug: string, list: ReadonlyArray<Op>, batchId?: string) =>
    applyBoardOps(deps, actor, slug, batchId === undefined ? { ops: list } : { ops: list, batchId })

  /** A top-level board of Acme (or of `slug`), made by `actor`. */
  const board = async (actor = 'mia', input: Parameters<typeof createBoard>[3] = {}, slug = 'acme') => (await createBoard(deps, actor, slug, input)).id as CardId

  /** Makes a card on `boardId` through the ops endpoint and returns it as stored. */
  const make = async <T extends CardType>(boardId: CardId, type: T, options: Partial<Omit<NewCardOptions<T>, 'boardId'>> = {}, actor = 'mia', slug = 'acme') => {
    const card = newCard(type, { ...options, boardId })
    await ops(actor, slug, [{ _tag: 'create', card }])
    return get(card.id)
  }

  return { db, deps, clock, acme, evil, launchId, siteId, evilProjectId, stored, get, snapshot, ops, board, make }
}

export type BoardsWorld = Awaited<ReturnType<typeof boardsWorld>>
