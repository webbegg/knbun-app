import { Cause, Effect } from 'effect'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { reconcileRuns } from '../usecases/runner'

/**
 * Once at startup (M3 S5): ends the server-session runs a restart or crash cut off, those
 * marked running since before `bootedAt` (when this process built its app). A failure is
 * logged; those sessions then stay marked running until the next start.
 */
export const reconcileAgentRuns = (bootedAt: number) => reconcileRuns(bootedAt).pipe(
  Effect.provide(liveUpdatesOn(null)),
  Effect.catchCause(cause => Effect.sync(() => console.error('[knbun] ending interrupted agent runs failed', Cause.pretty(cause))))
)
