import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import { listProjectIssues } from '#layers/issues/server/usecases/issues'
import { MILESTONES_PER_PROJECT_MAX, PROJECTS_PER_WORKSPACE_MAX, UPDATES_PER_PROJECT_MAX } from '../../shared/projects'
import * as UseCases from '../usecases/projects'

/** The signed-in user's id, then `use`, answering domain failures. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

export const ProjectsHandlers = HttpApiBuilder.group(Api, 'projects', handlers => Effect.succeed(handlers
  .handle('list', ({ params }) => asUser(userId => UseCases.listProjects(userId, params.slug)))
  .handle('create', ({ params, payload }) => asUser(userId => UseCases.createProject(userId, params.slug, payload, PROJECTS_PER_WORKSPACE_MAX)))
  .handle('get', ({ params }) => asUser(userId => UseCases.getProject(userId, params.slug, params.projectId)))
  .handle('update', ({ params, payload }) => asUser(userId => UseCases.updateProject(userId, params.slug, params.projectId, payload)))
  .handle('delete', ({ params }) => asUser(userId => UseCases.deleteProject(userId, params.slug, params.projectId)))
  .handle('issues', ({ params }) => asUser(userId => listProjectIssues(userId, params.slug, params.projectId)))
  .handle('addMember', ({ params }) => asUser(userId => UseCases.addProjectMember(userId, params.slug, params.projectId, params.userId)))
  .handle('removeMember', ({ params }) => asUser(userId => UseCases.removeProjectMember(userId, params.slug, params.projectId, params.userId)))
  .handle('listUpdates', ({ params }) => asUser(userId => UseCases.listProjectUpdates(userId, params.slug, params.projectId)))
  .handle('postUpdate', ({ params, payload }) =>
    asUser(userId => UseCases.postProjectUpdate(userId, params.slug, params.projectId, payload, UPDATES_PER_PROJECT_MAX)))
  .handle('editUpdate', ({ params, payload }) =>
    asUser(userId => UseCases.editProjectUpdate(userId, params.slug, params.projectId, params.updateId, payload)))
  .handle('deleteUpdate', ({ params }) => asUser(userId => UseCases.deleteProjectUpdate(userId, params.slug, params.projectId, params.updateId)))
  .handle('createMilestone', ({ params, payload }) =>
    asUser(userId => UseCases.createMilestone(userId, params.slug, params.projectId, payload, MILESTONES_PER_PROJECT_MAX)))
  .handle('updateMilestone', ({ params, payload }) =>
    asUser(userId => UseCases.updateMilestone(userId, params.slug, params.projectId, params.milestoneId, payload)))
  .handle('deleteMilestone', ({ params }) => asUser(userId => UseCases.deleteMilestone(userId, params.slug, params.projectId, params.milestoneId)))
))
