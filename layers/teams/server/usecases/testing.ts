import { Clock, Effect, Layer, Schema } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import type { WorkspaceEvents } from '#layers/core/shared/realtime'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { CreateTeamPayload, RenameTeamPayload } from '../../shared/teams'
import type { CreateTeamInput, RenameTeamInput, TeamSummary } from '../../shared/teams'
import type { TeamRepository, Teams } from '../domain/ports'
import { teamsLayer } from '../infrastructure/teams-layer'
import * as UseCases from './teams'

// The teams use-cases as Promises over test repositories, with `(deps, ...args)`
// signatures, for the use-case tests. Failures reject as the tagged error.

export interface TeamDeps {
  teams: TeamRepository
  workspaces: WorkspaceRepository
  /** Makes someone's live-update streams reconnect with their new teams (see `membershipTopic`). */
  events: { revoke(topic: string): void }
  /** Archiving changes every member's sidebar. */
  workspaceEvents: WorkspaceEvents
  now?: () => number
}

const run = <A, E>(deps: TeamDeps, effect: Effect.Effect<A, E, Teams | Workspaces | LiveUpdates>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(
    teamsLayer(deps.teams),
    workspacesLayer(deps.workspaces),
    liveUpdatesFrom({ revoke: deps.events.revoke, workspaceEvents: deps.workspaceEvents })
  )),
  Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
))

/** Validates `input` as the API does (and the old use-cases did, before anything else). */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(error => new Invalid({ message: error.message })))

export const listTeams = (deps: TeamDeps, actorId: string, slug: string): Promise<TeamSummary[]> =>
  run(deps, UseCases.listTeams(actorId, slug))

export const createTeam = (deps: TeamDeps, actorId: string, slug: string, input: CreateTeamInput): Promise<TeamSummary> =>
  run(deps, Effect.flatMap(decode(CreateTeamPayload, input), data => UseCases.createTeam(actorId, slug, data)))

export const renameTeam = (deps: TeamDeps, actorId: string, slug: string, key: string, input: RenameTeamInput): Promise<TeamSummary> =>
  run(deps, Effect.flatMap(decode(RenameTeamPayload, input), data => UseCases.renameTeam(actorId, slug, key, data)))

export const archiveTeam = (deps: TeamDeps, actorId: string, slug: string, key: string): Promise<TeamSummary> =>
  run(deps, UseCases.archiveTeam(actorId, slug, key))

export const unarchiveTeam = (deps: TeamDeps, actorId: string, slug: string, key: string): Promise<TeamSummary> =>
  run(deps, UseCases.unarchiveTeam(actorId, slug, key))

export const addTeamMember = (deps: TeamDeps, actorId: string, slug: string, key: string, userId: string): Promise<void> =>
  run(deps, UseCases.addTeamMember(actorId, slug, key, userId))

export const removeTeamMember = (deps: TeamDeps, actorId: string, slug: string, key: string, userId: string): Promise<void> =>
  run(deps, UseCases.removeTeamMember(actorId, slug, key, userId))
