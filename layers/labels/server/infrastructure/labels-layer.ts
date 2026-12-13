import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Labels } from '../domain/ports'
import type { LabelRepository } from '../domain/ports'
import { createLabelRepository } from './label-repository'

/** The live port, over the app's database. */
export const LabelsLive = Layer.effect(Labels, Effect.map(Effect.service(Db), db => Labels.of(effectPort(Effect.map(db.client, createLabelRepository)))))

/** Over a given repository, for the use-case tests (`usecases/testing.ts`). */
export const labelsLayer = (repository: LabelRepository) => Layer.succeed(Labels, Labels.of(effectPort(Effect.succeed(repository))))
