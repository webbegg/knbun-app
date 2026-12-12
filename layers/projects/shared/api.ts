import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { Issues } from '#layers/issues/shared/types'
import { Milestone } from '#layers/workspace/shared/types'
import {
  CreateMilestonePayload, CreateProjectPayload, EditProjectUpdatePayload, ProjectSummaries, ProjectSummary, ProjectUpdate,
  ProjectUpdatePayload, ProjectUpdates, UpdateMilestonePayload, UpdateProjectPayload
} from './projects'

const base = '/api/workspaces/:slug/projects'
const workspace = { slug: Schema.String }
const project = { ...workspace, projectId: Schema.String }
const member = { ...project, userId: Schema.String }
const update = { ...project, updateId: Schema.String }
const milestone = { ...project, milestoneId: Schema.String }

/**
 * A workspace's projects, their people, updates and milestones. Non-members get 404, as for
 * something missing; progress counts only the caller's teams' issues. Every endpoint needs a
 * session, checked first: `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class ProjectsApi extends HttpApiGroup.make('projects').add(
  HttpApiEndpoint.get('list', base, { params: workspace, success: ProjectSummaries }),
  HttpApiEndpoint.post('create', base, { params: workspace, payload: CreateProjectPayload, success: ProjectSummary.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.get('get', `${base}/:projectId`, { params: project, success: ProjectSummary }),
  HttpApiEndpoint.patch('update', `${base}/:projectId`, { params: project, payload: UpdateProjectPayload, success: ProjectSummary }),
  /** Its issues stay, out of any project. */
  HttpApiEndpoint.delete('delete', `${base}/:projectId`, { params: project, success: HttpApiSchema.NoContent }),
  /** The project's issues from the caller's teams. */
  HttpApiEndpoint.get('issues', `${base}/:projectId/issues`, { params: project, success: Issues }),

  HttpApiEndpoint.put('addMember', `${base}/:projectId/members/:userId`, { params: member, success: HttpApiSchema.NoContent }),
  HttpApiEndpoint.delete('removeMember', `${base}/:projectId/members/:userId`, { params: member, success: HttpApiSchema.NoContent }),

  /** Newest first. */
  HttpApiEndpoint.get('listUpdates', `${base}/:projectId/updates`, { params: project, success: ProjectUpdates }),
  HttpApiEndpoint.post('postUpdate', `${base}/:projectId/updates`, { params: project, payload: ProjectUpdatePayload, success: ProjectUpdate.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.patch('editUpdate', `${base}/:projectId/updates/:updateId`, { params: update, payload: EditProjectUpdatePayload, success: ProjectUpdate }),
  HttpApiEndpoint.delete('deleteUpdate', `${base}/:projectId/updates/:updateId`, { params: update, success: HttpApiSchema.NoContent }),

  HttpApiEndpoint.post('createMilestone', `${base}/:projectId/milestones`, { params: project, payload: CreateMilestonePayload, success: Milestone.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.patch('updateMilestone', `${base}/:projectId/milestones/:milestoneId`, { params: milestone, payload: UpdateMilestonePayload, success: Milestone }),
  /** Its issues stay in the project, with no milestone. */
  HttpApiEndpoint.delete('deleteMilestone', `${base}/:projectId/milestones/:milestoneId`, { params: milestone, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
