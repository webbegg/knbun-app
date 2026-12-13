import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { Workspaces } from '../domain/ports'
import type { WorkspaceRepository } from '../domain/ports'
import { createWorkspaceRepository } from './workspace-repository'

/** `Workspaces` over a Promise repository (got per call, e.g. once the database is ready). A rejected query is a defect. */
export function workspacesFrom(repository: Effect.Effect<WorkspaceRepository>) {
  const run = <A>(query: (repo: WorkspaceRepository) => Promise<A>) =>
    Effect.flatMap(repository, repo => Effect.promise(() => query(repo)))
  return Workspaces.of({
    createWithDefaults: input => run(repo => repo.createWithDefaults(input)),
    listForUser: userId => run(repo => repo.listForUser(userId)),
    findMembership: (slug, userId) => run(repo => repo.findMembership(slug, userId)),
    listTeamsWithStates: (workspaceId, userId) => run(repo => repo.listTeamsWithStates(workspaceId, userId)),
    listMembers: workspaceId => run(repo => repo.listMembers(workspaceId)),
    listLabels: workspaceId => run(repo => repo.listLabels(workspaceId)),
    listProjects: workspaceId => run(repo => repo.listProjects(workspaceId)),
    listMilestones: workspaceId => run(repo => repo.listMilestones(workspaceId))
  })
}

/** The live port, over the app's database. */
export const WorkspacesLive = Layer.effect(Workspaces, Effect.map(
  Effect.service(Db),
  db => workspacesFrom(Effect.map(db.client, createWorkspaceRepository))
))

/** Over a given repository, for the use-case tests (`usecases/testing.ts`). */
export const workspacesLayer = (repository: WorkspaceRepository) =>
  Layer.succeed(Workspaces, workspacesFrom(Effect.succeed(repository)))
