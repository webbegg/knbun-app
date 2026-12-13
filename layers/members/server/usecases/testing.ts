import { Clock, Effect, Layer, Schema } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { UpdateMemberPayload } from '../../shared/members'
import type { UpdateMemberInput, WorkspaceMember } from '../../shared/members'
import { CreateInvitePayload } from '../../shared/invites'
import type { CreateInviteInput, Invite, InvitePreview } from '../../shared/invites'
import type { InviteRepository, Invites, MemberRepository, Members } from '../domain/ports'
import { invitesLayer, membersLayer } from '../infrastructure/members-layer'
import * as MemberUseCases from './members'
import * as InviteUseCases from './invites'

// The members and invites use-cases as Promises over test repositories, with
// `(deps, ...args)` signatures, for the use-case tests. Failures reject as the tagged error.

export interface MemberDeps {
  members: MemberRepository
  workspaces: WorkspaceRepository
  /** Ends a removed member's live-update streams (see `membershipTopic`). */
  events: { revoke(topic: string): void }
  now?: () => number
}

export interface InviteDeps {
  invites: InviteRepository
  workspaces: WorkspaceRepository
  now?: () => number
}

const withClock = (now: (() => number) | undefined) => Effect.provideService(Clock.Clock, clockAt(now ?? Date.now))

const runMembers = <A, E>(deps: MemberDeps, effect: Effect.Effect<A, E, Members | Workspaces | LiveUpdates>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(
    membersLayer(deps.members),
    workspacesLayer(deps.workspaces),
    // Member changes never announce workspace changes.
    liveUpdatesFrom({ revoke: deps.events.revoke, workspaceEvents: { publish: () => {} } })
  )),
  withClock(deps.now)
))

const runInvites = <A, E>(deps: InviteDeps, effect: Effect.Effect<A, E, Invites | Workspaces>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(invitesLayer(deps.invites), workspacesLayer(deps.workspaces))),
  withClock(deps.now)
))

/** Validates `input` as the API does (and the old use-cases did, before anything else). */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(error => new Invalid({ message: error.message })))

export const listMembers = (deps: MemberDeps, actorId: string, slug: string): Promise<WorkspaceMember[]> =>
  runMembers(deps, MemberUseCases.listMembers(actorId, slug))

export const changeMemberRole = (deps: MemberDeps, actorId: string, slug: string, userId: string, input: UpdateMemberInput): Promise<WorkspaceMember> =>
  runMembers(deps, Effect.flatMap(decode(UpdateMemberPayload, input), data => MemberUseCases.changeMemberRole(actorId, slug, userId, data)))

export const removeMember = (deps: MemberDeps, actorId: string, slug: string, userId: string): Promise<void> =>
  runMembers(deps, MemberUseCases.removeMember(actorId, slug, userId))

export const createInvite = (deps: InviteDeps, actorId: string, slug: string, input: CreateInviteInput): Promise<{ invite: Invite, token: string }> =>
  runInvites(deps, Effect.flatMap(decode(CreateInvitePayload, input), data => InviteUseCases.createInvite(actorId, slug, data)))

export const listInvites = (deps: InviteDeps, actorId: string, slug: string): Promise<Invite[]> =>
  runInvites(deps, InviteUseCases.listInvites(actorId, slug))

export const revokeInvite = (deps: InviteDeps, actorId: string, slug: string, inviteId: string): Promise<void> =>
  runInvites(deps, InviteUseCases.revokeInvite(actorId, slug, inviteId))

export const previewInvite = (deps: InviteDeps, userId: string, token: string): Promise<InvitePreview> =>
  runInvites(deps, InviteUseCases.previewInvite(userId, token))

export const acceptInvite = (deps: InviteDeps, userId: string, token: string): Promise<{ slug: string }> =>
  runInvites(deps, InviteUseCases.acceptInvite(userId, token))
