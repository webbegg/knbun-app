import { Cause, Effect, Exit } from 'effect'

/**
 * Runs a use-case for a test, its services already provided. A domain failure rejects as
 * the tagged error itself (`_tag`, `message`, `code`); a defect rejects with what was thrown.
 * Each layer's `usecases/testing.ts` wraps its use-cases with it, keeping the tests' calls.
 */
export async function runUseCase<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  throw Cause.squash(exit.cause)
}
