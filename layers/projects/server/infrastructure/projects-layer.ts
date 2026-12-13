import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { ProjectMilestones, Projects, ProjectUpdates } from '../domain/ports'
import type { ProjectMilestoneRepository, ProjectRepository, ProjectUpdateRepository } from '../domain/ports'
import { createProjectMilestoneRepository } from './project-milestone-repository'
import { createProjectRepository } from './project-repository'
import { createProjectUpdateRepository } from './project-update-repository'

/** The live ports, over the app's database. */
export const ProjectsPortsLive = Layer.mergeAll(
  Layer.effect(Projects, Effect.map(Effect.service(Db), db => Projects.of(effectPort(Effect.map(db.client, createProjectRepository))))),
  Layer.effect(ProjectMilestones, Effect.map(Effect.service(Db), db => ProjectMilestones.of(effectPort(Effect.map(db.client, createProjectMilestoneRepository))))),
  Layer.effect(ProjectUpdates, Effect.map(Effect.service(Db), db => ProjectUpdates.of(effectPort(Effect.map(db.client, createProjectUpdateRepository)))))
)

/** Over given repositories, for the use-case tests (`usecases/testing.ts`). */
export const projectsPortsLayer = (repositories: { projects: ProjectRepository, milestones: ProjectMilestoneRepository, updates: ProjectUpdateRepository }) => Layer.mergeAll(
  Layer.succeed(Projects, Projects.of(effectPort(Effect.succeed(repositories.projects)))),
  Layer.succeed(ProjectMilestones, ProjectMilestones.of(effectPort(Effect.succeed(repositories.milestones)))),
  Layer.succeed(ProjectUpdates, ProjectUpdates.of(effectPort(Effect.succeed(repositories.updates))))
)
