import { Clock, Effect, Layer, Schema, SchemaIssue } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { runFacade } from '#layers/core/server/facade'
import { clockAt } from '#layers/core/server/clock'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { CreateIssuePayload, UpdateIssuePayload, withoutUndefined } from '../../shared/domain'
import type { CreateIssueInput, UpdateIssueInput } from '../../shared/domain'
import { CommentPayload } from '../../shared/detail'
import type { Issue, IssueComment, TimelineEntry } from '../../shared/types'
import type { CommentRepository, Comments, IssueEventPublisher, IssueEvents, IssueRepository, Issues } from '../domain/ports'
import { issuesLayer } from '../infrastructure/issues-layers'
import * as UseCases from './issues'

// Promise facades over the Effect use-cases, with today's `(deps, ...args)` signatures,
// for callers not yet on Effect (MCP, the projects route, tests). Removed in T11 (D11).

export interface IssueDeps {
  workspaces: WorkspaceRepository
  issues: IssueRepository
  comments: CommentRepository
  events: IssueEventPublisher
}

type Services = Workspaces | Issues | Comments | IssueEvents

const run = <A, E>(deps: IssueDeps, effect: Effect.Effect<A, E, Services>) =>
  runFacade(Effect.provide(effect, Layer.mergeAll(workspacesLayer(deps.workspaces), issuesLayer(deps))))

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/**
 * Validates `input` as the API does. An invalid one rejects with `invalid`, its message
 * listing each problem as `path: message` (`input: …` for the whole), as MCP showed before.
 */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(withoutUndefined(input), { errors: 'all' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

export const listTeamIssues = (deps: IssueDeps, userId: string, slug: string, teamKey: string): Promise<Issue[]> =>
  run(deps, UseCases.listTeamIssues(userId, slug, teamKey))

export const createIssue = (deps: IssueDeps, userId: string, slug: string, teamKey: string, input: CreateIssueInput): Promise<Issue> =>
  run(deps, UseCases.createIssue(userId, slug, teamKey, decode(CreateIssuePayload, input)))

export const getIssue = (deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<Issue> =>
  run(deps, UseCases.getIssue(userId, slug, identifier))

export const updateIssue = (deps: IssueDeps, userId: string, slug: string, identifier: string, input: typeof UpdateIssuePayload.Encoded | UpdateIssueInput): Promise<Issue> =>
  run(deps, UseCases.updateIssue(userId, slug, identifier, decode(UpdateIssuePayload, input)))

export const getIssueTimeline = (deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<TimelineEntry[]> =>
  run(deps, UseCases.getIssueTimeline(userId, slug, identifier))

export const addComment = (deps: IssueDeps, userId: string, slug: string, identifier: string, input: { body: string }): Promise<IssueComment> =>
  run(deps, UseCases.addComment(userId, slug, identifier, decode(CommentPayload, input)))

export const updateComment = (deps: IssueDeps, userId: string, slug: string, identifier: string, commentId: string, input: { body: string }): Promise<IssueComment> =>
  run(deps, UseCases.updateComment(userId, slug, identifier, commentId, decode(CommentPayload, input)))

export const deleteComment = (deps: IssueDeps, userId: string, slug: string, identifier: string, commentId: string): Promise<void> =>
  run(deps, UseCases.deleteComment(userId, slug, identifier, commentId))

export const deleteIssue = (deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<Issue> =>
  run(deps, UseCases.deleteIssue(userId, slug, identifier))

export const restoreIssue = (deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<Issue> =>
  run(deps, UseCases.restoreIssue(userId, slug, identifier))

export const listProjectIssues = (deps: IssueDeps, userId: string, slug: string, projectId: string): Promise<Issue[]> =>
  run(deps, UseCases.listProjectIssues(userId, slug, projectId))

export const listDeletedIssues = (deps: IssueDeps, userId: string, slug: string): Promise<Issue[]> =>
  run(deps, UseCases.listDeletedIssues(userId, slug))

export const listEventTopics = (deps: IssueDeps, userId: string, slug: string): Promise<{ topics: string[], revokedTopic: string }> =>
  run(deps, UseCases.listEventTopics(userId, slug))

/** Empties the trash of what was deleted more than TRASH_DAYS before `now`. */
export const purgeDeletedIssues = (issues: IssueRepository, now = Date.now()): Promise<number> =>
  runFacade(UseCases.purgeDeletedIssues().pipe(
    Effect.provide(issuesLayer({ issues, comments: unusedPort(), events: { publish: () => {} } })),
    Effect.provideService(Clock.Clock, clockAt(() => now))
  ))

const unusedPort = () => new Proxy({} as CommentRepository, { get: () => () => Promise.reject(new Error('not used')) })

export { TRASH_DAYS } from './issues'
