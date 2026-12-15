import { Effect, Layer } from 'effect'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import { ProjectHooks } from '#layers/projects/server/domain/ports'
import type { ProjectHooksShape } from '#layers/projects/server/domain/ports'
import { DocHooks } from '#layers/docs/server/domain/ports'
import type { DocHooksShape } from '#layers/docs/server/domain/ports'
import { inBackground, resurface, resurfaceForSpec } from '../usecases/resurface'
import { IdeaWork } from './idea-work'

type Services = Exclude<Effect.Services<ReturnType<typeof resurface> | ReturnType<typeof resurfaceForSpec>>, LiveUpdates>

/**
 * What each hook needs to run its work in the app's scope: the services the work uses, with
 * live updates that have no tab (resurfacing is nobody's request, so its changes reach every
 * open stream), and the background work of the ideas layer.
 */
const background = Effect.gen(function* () {
  const services = yield* Effect.context<Services | Events>()
  return {
    work: yield* IdeaWork,
    runtime: liveUpdatesOn(null).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  }
})

/**
 * The projects and docs layers' hook ports (M4 S11, D2): a project created, or a spec
 * updated, resurfaces archived ideas, forked into the app's scope so the write never waits on
 * it or fails with it. The projects and docs layers never import ideas.
 */
export const ProjectHooksLive = Layer.effect(ProjectHooks, Effect.map(background, ({ work, runtime }) => ({
  onCreated: project => inBackground(work, `for the new project ${project.id}`, resurface({
    workspaceId: project.workspaceId, projectId: project.id, name: project.name, description: project.description, spec: ''
  }).pipe(Effect.provide(runtime)))
} satisfies ProjectHooksShape)))

export const DocHooksLive = Layer.effect(DocHooks, Effect.map(background, ({ work, runtime }) => ({
  onUpdated: doc => doc.projectId === null
    ? Effect.void
    : inBackground(work, `for the spec ${doc.id}`, resurfaceForSpec({ workspaceId: doc.workspaceId, projectId: doc.projectId, body: doc.body }).pipe(Effect.provide(runtime)))
} satisfies DocHooksShape)))
