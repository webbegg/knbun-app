import { Effect, Schedule } from 'effect'
import { sweepWorkingCopies } from '../usecases/coding'

/**
 * Removes the working copies of coding sessions that ended without the coding layer hearing of
 * it (an agent member removed, a start that failed late), at once, then every hour (M6 S2).
 */
export const sweepWorkingCopiesJob = sweepWorkingCopies.pipe(Effect.repeat(Schedule.fixed('1 hour')), Effect.asVoid)
