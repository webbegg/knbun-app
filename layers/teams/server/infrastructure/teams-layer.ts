import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Teams } from '../domain/ports'
import type { TeamRepository } from '../domain/ports'
import { createTeamRepository } from './team-repository'

/** The live port, over the app's database. */
export const TeamsLive = Layer.effect(Teams, Effect.map(Effect.service(Db), db => Teams.of(effectPort(Effect.map(db.client, createTeamRepository)))))

/** Over a given repository, for the use-case tests (`usecases/testing.ts`). */
export const teamsLayer = (repository: TeamRepository) => Layer.succeed(Teams, Teams.of(effectPort(Effect.succeed(repository))))
