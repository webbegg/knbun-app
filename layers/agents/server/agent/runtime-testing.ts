import { Effect, Layer, Stream } from 'effect'
import { AgentRuntime, RuntimeFailed } from './runtime'
import type { RuntimeMessage, RuntimeOptions } from './runtime'

/** One run's script: its messages, a failure, or messages then a pause until interrupted. */
export type RunScript
  = | readonly RuntimeMessage[]
    | { readonly fail: string }
    | { readonly messages: readonly RuntimeMessage[], readonly hang: true }
  /** Plays `messages` once `after` settles, e.g. to hold a run open while a test checks something. */
    | { readonly messages: readonly RuntimeMessage[], readonly after: Promise<unknown> }

export interface ScriptedRuntime {
  readonly layer: Layer.Layer<AgentRuntime>
  readonly run: (options: RuntimeOptions) => Stream.Stream<RuntimeMessage, RuntimeFailed>
  /** Every run's options, in order. */
  readonly calls: RuntimeOptions[]
}

/** A successful one-turn result. */
export const resultMessage = (overrides: Partial<Extract<RuntimeMessage, { type: 'result' }>> = {}): RuntimeMessage => ({
  type: 'result',
  subtype: 'success',
  result: 'pong',
  costUsd: 0.01,
  turns: 1,
  durationMs: 1200,
  errors: [],
  ...overrides
})

/**
 * A deterministic `AgentRuntime`: each run plays `script(options, index)` (a list, or the
 * one given for every run).
 */
export function scriptedRuntime(script: RunScript | ((options: RuntimeOptions, index: number) => RunScript)): ScriptedRuntime {
  const calls: RuntimeOptions[] = []
  const run = (options: RuntimeOptions) => Stream.suspend(() => {
    const index = calls.push(options) - 1
    const step = typeof script === 'function' ? script(options, index) : script
    if ('fail' in step) return Stream.fail(new RuntimeFailed({ message: step.fail }))
    if ('hang' in step) return Stream.concat(Stream.fromIterable(step.messages), Stream.fromEffect(Effect.never))
    if ('after' in step) return Stream.unwrap(Effect.map(Effect.promise(() => step.after), () => Stream.fromIterable(step.messages)))
    return Stream.fromIterable(step)
  })
  return { run, calls, layer: Layer.succeed(AgentRuntime, AgentRuntime.of({ run })) }
}
