import { Context, Effect, Exit, Fiber, Layer, Scope, Semaphore } from 'effect'

/**
 * Work the ideas layer does after a request has answered (M4 S2: "a capture never waits on a
 * model call"), and what an evaluation remembers between its runs. Background work lives in
 * the app's scope, not the request's, so it outlives the request; disposing the app
 * interrupts it (the retry job picks up what was lost, S4).
 */
export class IdeaWork extends Context.Service<IdeaWork, {
  /** Forks `work` in the app's scope. It must handle its own failures. */
  readonly fork: (work: Effect.Effect<void>) => Effect.Effect<void>
  /** Waits until the work forked so far has finished, for tests. */
  readonly settled: () => Effect.Effect<void>
  /** The candidate projects chosen when an idea's evaluation started, so every run of it sees the same briefing. */
  readonly candidates: Map<string, readonly string[]>
  /** Ideas with a proposal being accepted or rejected right now: a second decision on any proposal of one is refused (S6). */
  readonly deciding: Set<string>
  /** Runs `effect` once the workspace's earlier keeps (guidance, S10) are done, so keeps of one workspace run one at a time. */
  readonly keeping: <A, E, R>(workspaceId: string, effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** When each project was last resurfaced for (epoch ms): at most once per project per hour (S11, D21). */
  readonly resurfaced: Map<string, number>
}>()('knbun/ideas/IdeaWork') {
  static readonly layer = Layer.effect(IdeaWork, Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), scope => Scope.close(scope, Exit.void))
    const running = new Set<Fiber.Fiber<void>>()
    // One process, so an in-process lock is enough (as for the document writes): one permit per workspace.
    const keeps = new Map<string, Semaphore.Semaphore>()
    return IdeaWork.of({
      fork: work => Effect.gen(function* () {
        const fiber = yield* Effect.forkIn(work, scope)
        running.add(fiber)
        yield* Effect.forkIn(Effect.ensuring(Fiber.await(fiber), Effect.sync(() => running.delete(fiber))), scope)
      }),
      settled: () => Effect.suspend(() => Effect.forEach([...running], fiber => Fiber.await(fiber), { discard: true })),
      candidates: new Map(),
      deciding: new Set(),
      keeping: (workspaceId, effect) => {
        const lock = keeps.get(workspaceId) ?? Semaphore.makeUnsafe(1)
        keeps.set(workspaceId, lock)
        return lock.withPermits(1)(effect)
      },
      resurfaced: new Map()
    })
  }))
}
