import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Readiness } from '../domain/ports'
import { createReadinessRepository } from './readiness-repository'
import { IssueHooksLive } from './readiness-hooks'
import { ReadinessToolsLive } from './readiness-tools'
import { ReadinessWork } from './readiness-work'

/** The live readiness services, over the app's database: the repository and the background work. */
export const ReadinessPortsLive = Layer.mergeAll(
  Layer.effect(Readiness, Effect.map(Effect.service(Db), db => Readiness.of(effectPort(Effect.map(db.client, createReadinessRepository))))),
  ReadinessWork.layer
)

/** The readiness services plus what they provide to the issues layer (`IssueHooks`) and the agents layer (`ReadinessTools`), D2. */
export const ReadinessLive = Layer.provideMerge(Layer.mergeAll(IssueHooksLive, ReadinessToolsLive), ReadinessPortsLive)
