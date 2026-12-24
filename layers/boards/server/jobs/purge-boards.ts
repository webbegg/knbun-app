import { Cause, Effect, Schedule } from 'effect'
import { purgeBoards as purgeBoardsUseCase } from '../usecases/boards'

/**
 * One run: deletes the cards trashed over TRASH_DAYS ago and forgets old batch ids. A failure
 * is logged, not raised; an interruption is not a failure and goes on.
 */
export const purgeBoardsOnce = purgeBoardsUseCase().pipe(
  Effect.tap(({ cards, batches }) => cards > 0 || batches > 0
    ? Effect.sync(() => console.info(`[knbun] purged ${cards} trashed board card(s) and ${batches} applied batch(es)`))
    : Effect.void),
  Effect.asVoid,
  Effect.catchCause(cause => Cause.hasInterruptsOnly(cause)
    ? Effect.failCause(cause)
    : Effect.sync(() => console.error('[knbun] purging the boards trash failed', Cause.pretty(cause))))
)

/**
 * Purges once now, then every hour, for as long as the fiber runs (the Nitro startup plugin
 * forks it; closing the app interrupts it). A failed run is logged and the next tick still runs.
 */
export const purgeBoards = purgeBoardsOnce.pipe(Effect.repeat(Schedule.fixed('1 hour')), Effect.asVoid)
