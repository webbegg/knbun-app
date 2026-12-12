import { Effect } from 'effect'
import type { Clock } from 'effect'

/** A clock reading `now()` each time (so a test can move time between calls); sleeps are instant. */
export function clockAt(now: () => number): Clock.Clock {
  const nanos = () => BigInt(now()) * 1_000_000n
  return {
    currentTimeMillisUnsafe: now,
    currentTimeMillis: Effect.sync(now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: () => Effect.void
  }
}
