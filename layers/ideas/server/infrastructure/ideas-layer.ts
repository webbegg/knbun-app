import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Ideas } from '../domain/ports'
import type { IdeaRepository } from '../domain/ports'
import { createIdeaRepository } from './idea-repository'
import { IdeaToolsLive } from './idea-tools'
import { EvaluationHooksLive } from './evaluation-hooks'
import { DocHooksLive, ProjectHooksLive } from './resurface-hooks'
import { IdeaWork } from './idea-work'

/** The live ideas services, over the app's database: the repository and the background work they share. */
export const IdeasPortsLive = Layer.mergeAll(
  Layer.effect(Ideas, Effect.map(Effect.service(Db), db => Ideas.of(effectPort(Effect.map(db.client, createIdeaRepository))))),
  IdeaWork.layer
)

/**
 * The ideas services plus what they provide to the agents layer (D2): the `IdeaTools` port
 * its MCP tools call and the `EvaluationHooks` its runner reports to, and to the projects and
 * docs layers (`ProjectHooks`, `DocHooks`: resurfacing, S11).
 */
export const IdeasLive = Layer.provideMerge(Layer.mergeAll(IdeaToolsLive, EvaluationHooksLive, ProjectHooksLive, DocHooksLive), IdeasPortsLive)

/** Over a given repository, for the use-case tests. */
export const ideasPortsLayer = (repository: IdeaRepository) => Layer.mergeAll(
  Layer.succeed(Ideas, Ideas.of(effectPort(Effect.succeed(repository)))),
  IdeaWork.layer
)
