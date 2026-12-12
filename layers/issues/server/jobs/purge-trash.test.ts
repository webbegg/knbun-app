import { afterEach, describe, expect, it, vi } from 'vitest'
import { Effect, Fiber, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { effectPort } from '#layers/core/server/db/port'
import { TRASH_DAYS } from '../../shared/domain'
import { Issues } from '../domain/ports'
import type { IssueRepository } from '../domain/ports'
import { purgeTrash } from './purge-trash'

const HOUR = 3_600_000
const DAY = 86_400_000

/** An issue repository that records each purge's cutoff, and fails the runs listed in `failing`. */
function purgeSpy(failing: number[] = []) {
  const cutoffs: number[] = []
  const repository = {
    purgeDeletedBefore: async (cutoff: number) => {
      cutoffs.push(cutoff)
      if (failing.includes(cutoffs.length)) {
        throw new Error('database is locked')
      }
      return 2
    }
  } as unknown as IssueRepository
  return { cutoffs, layer: Layer.succeed(Issues, Issues.of(effectPort(Effect.succeed(repository)))) }
}

/** Runs the job for `hours` of test time and reports what it did. */
const runFor = (hours: number, layer: Layer.Layer<Issues>) => Effect.runPromise(Effect.gen(function* () {
  const fiber = yield* Effect.forkChild(purgeTrash)
  yield* TestClock.adjust(0)
  for (let i = 0; i < hours; i++) {
    yield* TestClock.adjust('1 hour')
  }
  yield* Fiber.interrupt(fiber)
}).pipe(Effect.provide(layer), Effect.provide(TestClock.layer())))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('purgeTrash', () => {
  it('runs at once, then every hour, cutting off what is older than TRASH_DAYS', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { cutoffs, layer } = purgeSpy()
    await runFor(2, layer)

    // TestClock starts at 0: the boot run, then one per hour.
    expect(cutoffs).toEqual([0, HOUR, 2 * HOUR].map(now => now - TRASH_DAYS * DAY))
    expect(info).toHaveBeenCalledWith('[knbun] purged 2 issue(s) from the trash')
  })

  it('logs a failed run and still runs the next one', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { cutoffs, layer } = purgeSpy([1])
    await runFor(1, layer)

    // The next run is still on the hour, not retried at once.
    expect(cutoffs).toEqual([0, HOUR].map(now => now - TRASH_DAYS * DAY))
    expect(error).toHaveBeenCalledWith('[knbun] purging the trash failed', expect.stringContaining('database is locked'))
  })
})
