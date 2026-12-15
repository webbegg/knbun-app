import { Clock, Effect, Layer, Schema, SchemaIssue } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import type { WorkspaceEvents } from '#layers/core/shared/realtime'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import type { Milestone } from '#layers/workspace/shared/types'
import { withoutUndefined } from '#layers/issues/shared/domain'
import {
  CreateMilestonePayload, CreateProjectPayload, EditProjectUpdatePayload, MILESTONES_PER_PROJECT_MAX, ProjectUpdatePayload,
  PROJECTS_PER_WORKSPACE_MAX, UpdateMilestonePayload, UpdateProjectPayload, UPDATES_PER_PROJECT_MAX
} from '../../shared/projects'
import type {
  CreateMilestoneInput, CreateProjectInput, EditProjectUpdateInput, ProjectSummary, ProjectUpdate, ProjectUpdateInput,
  UpdateMilestoneInput, UpdateProjectInput
} from '../../shared/projects'
import { ProjectHooks } from '../domain/ports'
import type { ProjectHooksShape, ProjectMilestoneRepository, ProjectMilestones, ProjectRepository, Projects, ProjectUpdateRepository, ProjectUpdates } from '../domain/ports'
import { projectsPortsLayer } from '../infrastructure/projects-layer'
import * as UseCases from './projects'

// The projects use-cases as Promises over test repositories, with `(deps, ...args)`
// signatures, for the use-case tests. Failures reject as the tagged error.

export interface ProjectDeps {
  projects: ProjectRepository
  updates: ProjectUpdateRepository
  milestones: ProjectMilestoneRepository
  workspaces: WorkspaceRepository
  /** Tells members' open apps that the projects changed. */
  events: WorkspaceEvents
  /** What the use-cases tell others after a write; the no-op default when not given (M4 S11). */
  hooks?: ProjectHooksShape
  /** Defaults to PROJECTS_PER_WORKSPACE_MAX. */
  maxProjects?: number
  /** Defaults to UPDATES_PER_PROJECT_MAX. */
  maxUpdates?: number
  /** Defaults to MILESTONES_PER_PROJECT_MAX. */
  maxMilestones?: number
  /** Epoch ms; defaults to Date.now. */
  now?: () => number
}

type Services = Projects | ProjectMilestones | ProjectUpdates | Workspaces | LiveUpdates

const run = <A, E>(deps: ProjectDeps, effect: Effect.Effect<A, E, Services>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(
    projectsPortsLayer(deps),
    deps.hooks === undefined ? Layer.empty : Layer.succeed(ProjectHooks, deps.hooks),
    workspacesLayer(deps.workspaces),
    // Project changes never close anyone's streams.
    liveUpdatesFrom({ revoke: () => {}, workspaceEvents: deps.events })
  )),
  Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
))

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/**
 * Validates `input` as the API does, before anything else. An invalid one rejects with
 * `invalid`, its message listing each problem as `path: message`, as MCP showed before.
 */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(withoutUndefined(input), { errors: 'all' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

/** Decodes `input`, then runs `use` on it. */
const withInput = <S extends Schema.Decoder<unknown>, A, E>(deps: ProjectDeps, schema: S, input: unknown, use: (data: S['Type']) => Effect.Effect<A, E, Services>) =>
  run(deps, Effect.flatMap(decode(schema, input), use))

export const listProjects = (deps: ProjectDeps, actorId: string, slug: string): Promise<ProjectSummary[]> =>
  run(deps, UseCases.listProjects(actorId, slug))

export const getProject = (deps: ProjectDeps, actorId: string, slug: string, id: string): Promise<ProjectSummary> =>
  run(deps, UseCases.getProject(actorId, slug, id))

export const createProject = (deps: ProjectDeps, actorId: string, slug: string, input: CreateProjectInput): Promise<ProjectSummary> =>
  withInput(deps, CreateProjectPayload, input, data => UseCases.createProject(actorId, slug, data, deps.maxProjects ?? PROJECTS_PER_WORKSPACE_MAX))

export const updateProject = (deps: ProjectDeps, actorId: string, slug: string, id: string, input: UpdateProjectInput): Promise<ProjectSummary> =>
  withInput(deps, UpdateProjectPayload, input, patch => UseCases.updateProject(actorId, slug, id, patch))

export const deleteProject = (deps: ProjectDeps, actorId: string, slug: string, id: string): Promise<void> =>
  run(deps, UseCases.deleteProject(actorId, slug, id))

export const addProjectMember = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, userId: string): Promise<void> =>
  run(deps, UseCases.addProjectMember(actorId, slug, projectId, userId))

export const removeProjectMember = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, userId: string): Promise<void> =>
  run(deps, UseCases.removeProjectMember(actorId, slug, projectId, userId))

export const listProjectUpdates = (deps: ProjectDeps, actorId: string, slug: string, projectId: string): Promise<ProjectUpdate[]> =>
  run(deps, UseCases.listProjectUpdates(actorId, slug, projectId))

export const postProjectUpdate = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, input: ProjectUpdateInput): Promise<ProjectUpdate> =>
  withInput(deps, ProjectUpdatePayload, input, data => UseCases.postProjectUpdate(actorId, slug, projectId, data, deps.maxUpdates ?? UPDATES_PER_PROJECT_MAX))

export const editProjectUpdate = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, updateId: string, input: EditProjectUpdateInput): Promise<ProjectUpdate> =>
  withInput(deps, EditProjectUpdatePayload, input, patch => UseCases.editProjectUpdate(actorId, slug, projectId, updateId, patch))

export const deleteProjectUpdate = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, updateId: string): Promise<void> =>
  run(deps, UseCases.deleteProjectUpdate(actorId, slug, projectId, updateId))

export const createMilestone = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, input: CreateMilestoneInput): Promise<Milestone> =>
  withInput(deps, CreateMilestonePayload, input, data => UseCases.createMilestone(actorId, slug, projectId, data, deps.maxMilestones ?? MILESTONES_PER_PROJECT_MAX))

export const updateMilestone = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, milestoneId: string, input: UpdateMilestoneInput): Promise<Milestone> =>
  withInput(deps, UpdateMilestonePayload, input, patch => UseCases.updateMilestone(actorId, slug, projectId, milestoneId, patch))

export const deleteMilestone = (deps: ProjectDeps, actorId: string, slug: string, projectId: string, milestoneId: string): Promise<void> =>
  run(deps, UseCases.deleteMilestone(actorId, slug, projectId, milestoneId))
