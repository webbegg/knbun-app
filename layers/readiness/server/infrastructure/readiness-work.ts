import { Context, Effect, Exit, Fiber, Layer, Scope } from 'effect'

/**
 * Work the readiness layer does after a write has answered (M5 S3: scoring never holds up an
 * issue write), and the in-memory marks of its hourly limits (D6: a restart loses them, and the
 * `pending` rows lose nothing). Background work lives in the app's scope; disposing the app
 * interrupts it, and the job picks up what was left pending.
 */
export class ReadinessWork extends Context.Service<ReadinessWork, {
  /** Forks `work` in the app's scope. It must handle its own failures. */
  readonly fork: (work: Effect.Effect<void>) => Effect.Effect<void>
  /** Waits until the work forked so far (and what it forked) has finished, for tests. */
  readonly settled: () => Effect.Effect<void>
  /** When each issue was last checked automatically (epoch ms): at most once an hour. */
  readonly autoMarks: Map<string, number>
  /** Each workspace's automatic checks in the last hour (epoch ms). */
  readonly windows: Map<string, number[]>
  /** When a person last asked for a check of each issue (epoch ms): repeated presses start one check. */
  readonly asked: Map<string, number>
  /** Each workspace's triage passes in the last hour (epoch ms), M5 S6. */
  readonly triageWindows: Map<string, number[]>
}>()('knbun/readiness/ReadinessWork') {
  static readonly layer = Layer.effect(ReadinessWork, Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), scope => Scope.close(scope, Exit.void))
    const running = new Set<Fiber.Fiber<void>>()
    const settled = (): Effect.Effect<void> => Effect.suspend(() => running.size === 0
      ? Effect.void
      : Effect.forEach([...running], fiber => Fiber.await(fiber), { discard: true }).pipe(Effect.andThen(settled())))
    return ReadinessWork.of({
      fork: work => Effect.gen(function* () {
        const fiber = yield* Effect.forkIn(work, scope)
        running.add(fiber)
        yield* Effect.forkIn(Effect.ensuring(Fiber.await(fiber), Effect.sync(() => running.delete(fiber))), scope)
      }),
      settled,
      autoMarks: new Map(),
      windows: new Map(),
      asked: new Map(),
      triageWindows: new Map()
    })
  }))
}
