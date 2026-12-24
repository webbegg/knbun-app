import { afterEach, describe, expect, it, vi } from 'vitest'
import { Cause, Clock, Effect, Exit, Fiber, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { clockAt } from '#layers/core/server/clock'
import { effectPort } from '#layers/core/server/db/port'
import { createTestDb } from '#layers/core/server/db/testing'
import { users } from '#layers/auth/server/db/schema'
import { workspaces } from '#layers/workspace/server/db/schema'
import { BATCH_KEEP_HOURS, TRASH_DAYS } from '../../shared/limits'
import { boardAppliedBatches, boardCards } from '../db/schema'
import { Boards } from '../domain/ports'
import type { BoardRepository } from '../domain/ports'
import { BoardWriteLockLive, boardsPortsLayer } from '../infrastructure/boards-layer'
import { purgeBoards, purgeBoardsOnce } from './purge-boards'

const HOUR = 3_600_000
const DAY = 86_400_000

/** A repository that records each purge's cutoffs, and fails the runs listed in `failing`. */
function purgeSpy(failing: number[] = []) {
  const cards: number[] = []
  const batches: number[] = []
  const repository = {
    purgeTrashedBefore: async (cutoff: number) => {
      cards.push(cutoff)
      if (failing.includes(cards.length)) {
        throw new Error('database is locked')
      }
      return 2
    },
    pruneBatchesBefore: async (cutoff: number) => {
      batches.push(cutoff)
      return 3
    }
  } as unknown as BoardRepository
  return { cards, batches, layer: Layer.merge(Layer.succeed(Boards, Boards.of(effectPort(Effect.succeed(repository)))), BoardWriteLockLive) }
}

/** Runs the job for `hours` of test time and reports what it did. */
const runFor = (hours: number, layer: ReturnType<typeof purgeSpy>['layer']) => Effect.runPromise(Effect.gen(function* () {
  const fiber = yield* Effect.forkChild(purgeBoards)
  yield* TestClock.adjust(0)
  for (let i = 0; i < hours; i++) {
    yield* TestClock.adjust('1 hour')
  }
  yield* Fiber.interrupt(fiber)
}).pipe(Effect.provide(layer), Effect.provide(TestClock.layer())))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('purgeBoards', () => {
  it('runs at once, then every hour: cards trashed over TRASH_DAYS ago, batches older than BATCH_KEEP_HOURS', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { cards, batches, layer } = purgeSpy()
    await runFor(2, layer)

    // TestClock starts at 0: the boot run, then one per hour.
    expect(cards).toEqual([0, HOUR, 2 * HOUR].map(now => now - TRASH_DAYS * DAY))
    expect(batches).toEqual([0, HOUR, 2 * HOUR].map(now => now - BATCH_KEEP_HOURS * HOUR))
    expect(info).toHaveBeenCalledWith('[knbun] purged 2 trashed board card(s) and 3 applied batch(es)')
  })

  it('logs a failed run and still runs the next one', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { cards, layer } = purgeSpy([1])
    await runFor(1, layer)

    // The next run is still on the hour, not retried at once.
    expect(cards).toEqual([0, HOUR].map(now => now - TRASH_DAYS * DAY))
    expect(error).toHaveBeenCalledWith('[knbun] purging the boards trash failed', expect.stringContaining('database is locked'))
  })
})

describe('R3-002: purgeBoardsOnce and interruption', () => {
  it('interrupted inside the run, propagates the interruption and does not log \'purging the boards trash failed\'', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const interrupting = Layer.merge(Layer.succeed(Boards, Boards.of({
      purgeTrashedBefore: () => Effect.interrupt,
      pruneBatchesBefore: () => Effect.succeed(0)
    } as unknown as Boards['Service'])), BoardWriteLockLive)

    const exit = await Effect.runPromiseExit(purgeBoardsOnce.pipe(Effect.provide(interrupting), Effect.provideService(Clock.Clock, clockAt(() => 0))))

    expect(error).not.toHaveBeenCalledWith('[knbun] purging the boards trash failed', expect.anything())
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
  })
})

describe('purgeBoardsOnce over the database', () => {
  it('deletes old trash with what is inside it and old batch ids, and nothing else', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const db = await createTestDb()
    await db.insert(users).values({ id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
    await db.insert(workspaces).values([{ id: 'w', name: 'Acme', slug: 'acme' }, { id: 'w2', name: 'Other', slug: 'other' }])
    const now = Date.UTC(2026, 11, 13)
    const card = (id: string, workspaceId: string, over: Partial<typeof boardCards.$inferInsert> = {}): typeof boardCards.$inferInsert => ({
      id, workspaceId, projectId: null, boardId: null, columnId: null, createdBy: 'ana', type: 'board',
      x: 0, y: 0, w: 1, h: 1, z: 0, content: {}, rev: 1, createdAt: 1, updatedAt: 1, ...over
    })
    await db.insert(boardCards).values([
      card('old', 'w', { deletedAt: now - 31 * DAY }),
      card('old-inside', 'w', { boardId: 'old', type: 'note' }),
      card('old-other-ws', 'w2', { deletedAt: now - 40 * DAY }),
      card('recent', 'w', { deletedAt: now - 29 * DAY }),
      card('live', 'w')
    ])
    const batch = (batchId: string, appliedAt: number) => ({ workspaceId: 'w', actorId: 'ana', batchId, opsHash: 'h', result: { results: [] }, appliedAt })
    await db.insert(boardAppliedBatches).values([batch('stale-batch', now - 25 * HOUR), batch('fresh-batch', now - 23 * HOUR)])

    await Effect.runPromise(purgeBoardsOnce.pipe(
      Effect.provide(boardsPortsLayer(db)),
      Effect.provideService(Clock.Clock, clockAt(() => now))
    ))

    expect((await db.select({ id: boardCards.id }).from(boardCards).orderBy(boardCards.id)).map(r => r.id)).toEqual(['live', 'recent'])
    expect((await db.select({ id: boardAppliedBatches.batchId }).from(boardAppliedBatches)).map(r => r.id)).toEqual(['fresh-batch'])
  })
})
