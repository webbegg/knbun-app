import { Context, Deferred, Effect, Exit, Fiber, Layer, Scope } from 'effect'

/**
 * Why a run is aborted (M4 S4): a person's Stop, a revoke, or (the runner's own) the timeout,
 * with the person's name for the first two. It travels as data, so the run's end is reported
 * once, by the runner, with this same `by`.
 */
export interface RunAbort {
  readonly by: 'stop' | 'revoke' | 'timeout'
  readonly actorName?: string
}

interface Entry {
  readonly abort: Deferred.Deferred<RunAbort>
  fiber?: Fiber.Fiber<void>
}

/**
 * The runs going in this process, one per server session. A run lives in the app's scope,
 * not the request's, so it outlives the request that started it; disposing the app
 * interrupts it (startup reconciliation then records why). `abort` asks a run to stop with
 * a reason and waits until it has recorded its end.
 */
export class RunRegistry extends Context.Service<RunRegistry, {
  /** Starts `run` for the session; `aborted` succeeds with the reason once someone aborts it. */
  readonly start: (sessionId: string, run: (aborted: Effect.Effect<RunAbort>) => Effect.Effect<void>) => Effect.Effect<void>
  /** Whether a run was going; if so it has ended (with `reason`) when this returns. */
  readonly abort: (sessionId: string, reason: RunAbort) => Effect.Effect<boolean>
  /** Waits until the session's run (if any) has ended, for tests. */
  readonly settled: (sessionId: string) => Effect.Effect<void>
}>()('knbun/agents/RunRegistry') {
  static readonly layer = Layer.effect(RunRegistry, Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), scope => Scope.close(scope, Exit.void))
    const runs = new Map<string, Entry>()
    const wait = (entry: Entry | undefined) => entry?.fiber ? Effect.asVoid(Fiber.await(entry.fiber)) : Effect.void
    return RunRegistry.of({
      start: (sessionId, run) => Effect.gen(function* () {
        const entry: Entry = { abort: Deferred.makeUnsafe<RunAbort>() }
        runs.set(sessionId, entry)
        entry.fiber = yield* run(Deferred.await(entry.abort)).pipe(
          Effect.ensuring(Effect.sync(() => {
            if (runs.get(sessionId) === entry) runs.delete(sessionId)
          })),
          Effect.forkIn(scope)
        )
      }),
      abort: (sessionId, reason) => Effect.gen(function* () {
        const entry = runs.get(sessionId)
        if (!entry) return false
        yield* Deferred.succeed(entry.abort, reason)
        yield* wait(entry)
        return true
      }),
      settled: sessionId => wait(runs.get(sessionId))
    })
  }))
}
