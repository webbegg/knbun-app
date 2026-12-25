import { Effect, Layer, Semaphore } from 'effect'
import { Db } from '#layers/core/server/db/service'
import type { Db as Database } from '#layers/core/server/db/client'
import { effectPort } from '#layers/core/server/db/port'
import { makeContentCodec } from '../../shared/codec'
import { DEFAULT_LIMITS } from '../../shared/limits'
import type { BoardsLimitValues } from '../../shared/limits'
import { Boards, BoardsLimits, BoardStores, BoardWriteLock, ContentCodec, RefResolver, RefTargets } from '../domain/ports'
import { createBoardRepository } from './board-repository'
import { makeBoardStores } from './card-store'
import { createRefRepository } from './ref-resolver'

/** Permits of the gate every write holds one of and the purge holds all of. */
const GATE_PERMITS = 1_000_000

/**
 * The locks for board writes in this process. Module-level on purpose: their identity must not
 * depend on how or how often a Layer is built. An interactive transaction is no substitute: libsql
 * on a local file or `:memory:` has one connection, and two transactions there collide. knbun runs
 * as one process; several would need conditional SQL guards instead.
 */
const workspaceWrites = new Map<string, Semaphore.Semaphore>()
const gate = Semaphore.makeUnsafe(GATE_PERMITS)

const workspaceLock = (workspaceId: string) => {
  let lock = workspaceWrites.get(workspaceId)
  if (lock === undefined) {
    lock = Semaphore.makeUnsafe(1)
    workspaceWrites.set(workspaceId, lock)
  }
  return lock
}

/** Serializes board writes of one workspace; two workspaces' writes run side by side. */
export const BoardWriteLockLive = Layer.succeed(BoardWriteLock, BoardWriteLock.of({
  serialize: (workspaceId, effect) => gate.withPermits(1)(workspaceLock(workspaceId).withPermits(1)(effect)),
  exclusive: effect => gate.withPermits(GATE_PERMITS)(effect)
}))

export const BoardsLimitsLive = (limits: Partial<BoardsLimitValues> = {}) =>
  Layer.succeed(BoardsLimits, BoardsLimits.of({ ...DEFAULT_LIMITS, ...limits }))

/** The boards services over a database, got per call (e.g. once the database is ready). */
const boardsServices = (client: Effect.Effect<Database>) => Layer.mergeAll(
  Layer.succeed(Boards, Boards.of(effectPort(Effect.map(client, createBoardRepository)))),
  Layer.succeed(BoardStores, BoardStores.of({
    open: (workspaceId, actorId) => Effect.map(client, db => makeBoardStores(createBoardRepository(db), workspaceId, actorId))
  })),
  Layer.succeed(RefTargets, RefTargets.of(effectPort(Effect.map(client, createRefRepository)))),
  Layer.succeed(RefResolver, RefResolver.of(effectPort(Effect.map(client, createRefRepository)))),
  Layer.sync(ContentCodec, () => ContentCodec.of(makeContentCodec())),
  BoardWriteLockLive
)

/** The live boards services, over the app's database. */
export const BoardsPortsLive = Layer.unwrap(Effect.map(Effect.service(Db), db => Layer.mergeAll(boardsServices(db.client), BoardsLimitsLive())))

/** Over a given database, for the use-case tests (`usecases/testing.ts`). */
export const boardsPortsLayer = (db: Database, limits: Partial<BoardsLimitValues> = {}) =>
  Layer.mergeAll(boardsServices(Effect.succeed(db)), BoardsLimitsLive(limits))
