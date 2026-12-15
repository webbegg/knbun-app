import { Cause, Effect, Layer } from 'effect'
import type { Context } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { CodingWorkspace } from '#layers/agents/server/domain/ports'
import type { CodingWorkspaceShape } from '#layers/agents/server/domain/ports'
import { CodeHost, CodingSessions, SandboxCheck } from '../domain/ports'
import { codeHostLayer } from './code-host'
import { endWorkingCopy, setupDone, workingCopyChanges, workingCopyForRun } from '../usecases/coding'
import { createCodingSessionRepository } from './coding-session-repository'
import { sandboxCheckLayer } from './sandbox-check'
import { WorkingCopies } from './working-copies'

/** Test seams for the coding layer. */
export interface CodingOptions {
  /** Whether the server can sandbox commands; by default bubblewrap and socat on `PATH`. */
  sandboxCheck?: Context.Service.Shape<typeof SandboxCheck>
  /** Where knbun pushes and opens PRs; by default the workstation's git and gh. */
  codeHost?: Context.Service.Shape<typeof CodeHost>
}

/** The live coding services, over the app's database. */
export const codingPortsLayer = (options: CodingOptions = {}) => Layer.mergeAll(
  Layer.effect(CodingSessions, Effect.map(Effect.service(Db), db => CodingSessions.of(effectPort(Effect.map(db.client, createCodingSessionRepository))))),
  WorkingCopies.layer(),
  options.sandboxCheck === undefined ? sandboxCheckLayer() : Layer.succeed(SandboxCheck, SandboxCheck.of(options.sandboxCheck)),
  options.codeHost === undefined ? codeHostLayer() : Layer.succeed(CodeHost, CodeHost.of(options.codeHost))
)

/** The `CodingWorkspace` the agents layer asks for a coding run's working copy and reports an end to (M6 L4). */
export const CodingWorkspaceLive = Layer.effect(CodingWorkspace, Effect.gen(function* () {
  const services = yield* Effect.context<CodingSessions | WorkingCopies>()
  return {
    forRun: session => workingCopyForRun(session.id).pipe(Effect.provide(services)),
    setupDone: session => setupDone(session.id).pipe(Effect.provide(services)),
    changes: session => workingCopyChanges(session.id).pipe(
      Effect.provide(services),
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning(`[coding] reading the changes of session ${session.id} failed`, cause).pipe(Effect.as(null)))
    ),
    onEnded: session => endWorkingCopy(session.id).pipe(
      Effect.provide(services),
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logError(`[coding] removing the working copy of session ${session.id} failed`, cause))
    )
  } satisfies CodingWorkspaceShape
}))

/** The coding services plus the `CodingWorkspace` they provide to the agents layer. */
export const codingLayer = (options: CodingOptions = {}) => Layer.provideMerge(CodingWorkspaceLive, codingPortsLayer(options))
