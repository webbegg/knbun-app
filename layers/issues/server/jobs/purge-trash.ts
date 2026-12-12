import { Cause, Effect, Schedule } from 'effect'
import { purgeDeletedIssues } from '../usecases/issues'

/** One run: empties the trash of what is older than TRASH_DAYS. A failure is logged, not raised. */
export const purgeTrashOnce = purgeDeletedIssues().pipe(
  Effect.tap(purged => purged > 0 ? Effect.sync(() => console.info(`[knbun] purged ${purged} issue(s) from the trash`)) : Effect.void),
  Effect.asVoid,
  Effect.catchCause(cause => Effect.sync(() => console.error('[knbun] purging the trash failed', Cause.pretty(cause))))
)

/**
 * Empties the trash once now, then every hour, for as long as the fiber runs (the Nitro
 * startup plugin forks it; closing the app interrupts it). A failed run is logged and the
 * next tick still runs.
 */
export const purgeTrash = purgeTrashOnce.pipe(Effect.repeat(Schedule.fixed('1 hour')), Effect.asVoid)
