import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Invites, Members } from '../domain/ports'
import type { InviteRepository, MemberRepository } from '../domain/ports'
import { createInviteRepository } from './invite-repository'
import { createMemberRepository } from './member-repository'

/** The live ports, over the app's database. */
export const MembersPortsLive = Layer.mergeAll(
  Layer.effect(Invites, Effect.map(Effect.service(Db), db => Invites.of(effectPort(Effect.map(db.client, createInviteRepository))))),
  Layer.effect(Members, Effect.map(Effect.service(Db), db => Members.of(effectPort(Effect.map(db.client, createMemberRepository)))))
)

/** Over given repositories, for the use-case tests (`usecases/testing.ts`). */
export const invitesLayer = (repository: InviteRepository) => Layer.succeed(Invites, Invites.of(effectPort(Effect.succeed(repository))))
export const membersLayer = (repository: MemberRepository) => Layer.succeed(Members, Members.of(effectPort(Effect.succeed(repository))))
