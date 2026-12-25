import { Clock, Effect, Layer } from 'effect'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import { effectPort } from '#layers/core/server/db/port'
import type { Db } from '#layers/core/server/db/client'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { BoardsChange } from '#layers/core/shared/realtime'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { Projects } from '#layers/projects/server/domain/ports'
import type { ProjectRepository } from '#layers/projects/server/domain/ports'
import type { BoardFilter, NewBoardInput } from '../../shared/domain'
import type { BoardsLimitValues } from '../../shared/limits'
import type { OpsRequest } from '../../shared/ops'
import { boardsPortsLayer } from '../infrastructure/boards-layer'
import type { Boards, BoardsLimits, BoardStores, BoardWriteLock, ContentCodec, RefResolver, RefTargets } from '../domain/ports'
import type { RefTarget } from '../../shared/refs'
import type { RefKind } from '../../shared/card'
import * as UseCases from './boards'

// The boards use-cases as Promises over a test database, with `(deps, ...args)` signatures,
// for the use-case tests. Failures reject as the tagged error. Everything runs on the Drizzle
// repository, so the tests see what the app writes.

export interface BoardDeps {
  db: Db
  projects: ProjectRepository
  workspaces: WorkspaceRepository
  /** Lower the limits a test wants to hit. */
  limits?: Partial<BoardsLimitValues>
  /** Epoch ms; defaults to Date.now. */
  now?: () => number
  /** What the use-cases announce; dropped when not given. */
  boardsEvents?: (workspaceId: string, change: Omit<BoardsChange, 'scope'>) => void
}

type Services = Boards | BoardStores | BoardWriteLock | BoardsLimits | ContentCodec | RefTargets | RefResolver | Projects | Workspaces | LiveUpdates

export const run = <A, E>(deps: BoardDeps, effect: Effect.Effect<A, E, Services>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(
    boardsPortsLayer(deps.db, deps.limits),
    Layer.succeed(Projects, Projects.of(effectPort(Effect.succeed(deps.projects)))),
    workspacesLayer(deps.workspaces),
    liveUpdatesFrom({ revoke: () => {}, workspaceEvents: { publish: () => {} }, boardsEvents: deps.boardsEvents })
  )),
  Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
))

export const listBoards = (deps: BoardDeps, actorId: string, slug: string, filter: BoardFilter = {}) =>
  run(deps, UseCases.listBoards(actorId, slug, filter))

export const createBoard = (deps: BoardDeps, actorId: string, slug: string, input: NewBoardInput = {}) =>
  run(deps, UseCases.createBoard(actorId, slug, input))

export const getBoard = (deps: BoardDeps, actorId: string, slug: string, boardId: string) =>
  run(deps, UseCases.getBoard(actorId, slug, boardId))

export const applyBoardOps = (deps: BoardDeps, actorId: string, slug: string, request: OpsRequest) =>
  run(deps, UseCases.applyBoardOps(actorId, slug, request))

export const resolveRefs = (deps: BoardDeps, actorId: string, slug: string, targets: ReadonlyArray<RefTarget>) =>
  run(deps, UseCases.resolveRefs(actorId, slug, targets))

export const searchRefTargets = (deps: BoardDeps, actorId: string, slug: string, query: string) =>
  run(deps, UseCases.searchRefTargets(actorId, slug, query))

export const searchBoardCards = (deps: BoardDeps, actorId: string, slug: string, query: string) =>
  run(deps, UseCases.searchBoardCards(actorId, slug, query))

export const boardBacklinks = (deps: BoardDeps, actorId: string, slug: string, kind: RefKind, targetId: string) =>
  run(deps, UseCases.boardBacklinks(actorId, slug, kind, targetId))

export const readBoard = (deps: BoardDeps, actorId: string, slug: string, boardId: string) =>
  run(deps, UseCases.readBoard(actorId, slug, boardId))

export const addCard = (deps: BoardDeps, actorId: string, slug: string, input: UseCases.AddCardInput) =>
  run(deps, UseCases.addCard(actorId, slug, input))

export const purgeBoards = (deps: BoardDeps) =>
  run(deps, UseCases.purgeBoards())
