import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Ideas } from '../domain/ports'
import type { IdeaRepository } from '../domain/ports'
import { createIdeaRepository } from './idea-repository'
import { IdeaToolsLive } from './idea-tools'

/** The live ideas services, over the app's database. */
export const IdeasPortsLive = Layer.effect(Ideas, Effect.map(Effect.service(Db), db => Ideas.of(effectPort(Effect.map(db.client, createIdeaRepository)))))

/** The ideas services plus the `IdeaTools` port they provide to the agents layer's MCP tools (D2). */
export const IdeasLive = Layer.provideMerge(IdeaToolsLive, IdeasPortsLive)

/** Over a given repository, for the use-case tests. */
export const ideasPortsLayer = (repository: IdeaRepository) => Layer.succeed(Ideas, Ideas.of(effectPort(Effect.succeed(repository))))
