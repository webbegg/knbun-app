import { Effect, Layer, Schema } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import type { WorkspaceEvents } from '#layers/core/shared/realtime'
import { runFacade } from '#layers/core/server/facade'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { CreateLabelPayload, LABELS_PER_WORKSPACE_MAX, UpdateLabelPayload } from '../../shared/labels'
import type { CreateLabelInput, LabelSummary, UpdateLabelInput } from '../../shared/labels'
import type { LabelRepository, Labels } from '../domain/ports'
import { labelsLayer } from '../infrastructure/labels-layer'
import * as UseCases from './labels'

// Promise facades over the Effect use-cases, with the old `(deps, ...args)` signatures, for
// the use-case tests. Removed in T11 (D11).

export interface LabelDeps {
  labels: LabelRepository
  workspaces: WorkspaceRepository
  /** Tells members' open apps that the labels changed. */
  events: WorkspaceEvents
  /** Defaults to LABELS_PER_WORKSPACE_MAX. */
  maxLabels?: number
}

const run = <A, E>(deps: LabelDeps, effect: Effect.Effect<A, E, Labels | Workspaces | LiveUpdates>) => runFacade(effect.pipe(
  Effect.provide(Layer.mergeAll(
    labelsLayer(deps.labels),
    workspacesLayer(deps.workspaces),
    // Label changes never close anyone's streams.
    liveUpdatesFrom({ revoke: () => {}, workspaceEvents: deps.events })
  ))
))

/** Validates `input` as the API does (and the old use-cases did, before anything else). */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(error => new Invalid({ message: error.message })))

export const listLabels = (deps: LabelDeps, actorId: string, slug: string): Promise<LabelSummary[]> =>
  run(deps, UseCases.listLabels(actorId, slug))

export const createLabel = (deps: LabelDeps, actorId: string, slug: string, input: CreateLabelInput): Promise<LabelSummary> =>
  run(deps, Effect.flatMap(decode(CreateLabelPayload, input), data => UseCases.createLabel(actorId, slug, data, deps.maxLabels ?? LABELS_PER_WORKSPACE_MAX)))

export const updateLabel = (deps: LabelDeps, actorId: string, slug: string, id: string, input: UpdateLabelInput): Promise<LabelSummary> =>
  run(deps, Effect.flatMap(decode(UpdateLabelPayload, input), data => UseCases.updateLabel(actorId, slug, id, data)))

export const deleteLabel = (deps: LabelDeps, actorId: string, slug: string, id: string): Promise<void> =>
  run(deps, UseCases.deleteLabel(actorId, slug, id))
