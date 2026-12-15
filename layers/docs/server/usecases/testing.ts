import { Clock, Effect, Layer, Schema, SchemaIssue } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import { effectPort } from '#layers/core/server/db/port'
import { liveUpdatesFrom } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { DocsChange } from '#layers/core/shared/realtime'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { Projects } from '#layers/projects/server/domain/ports'
import type { ProjectRepository } from '#layers/projects/server/domain/ports'
import { withoutUndefined } from '#layers/issues/shared/domain'
import { CreateDocPayload, DocCommentPayload, UpdateDocPayload } from '../../shared/domain'
import type { CreateDocInput, Doc, DocComment, DocCommentInput, DocFilter, DocRevision, DocRevisionSummary, DocSearchResult, DocSummary, UpdateDocInput } from '../../shared/domain'
import { DocHooks } from '../domain/ports'
import type { DocCommentRepository, DocCommentsPort, DocHooksShape, Docs, DocsLimits, DocumentRepository, DocWriteLock } from '../domain/ports'
import { docsPortsLayer } from '../infrastructure/docs-layer'
import * as UseCases from './docs'
import * as CommentUseCases from './comments'

// The docs use-cases as Promises over test repositories, with `(deps, ...args)`
// signatures, for the use-case tests. Failures reject as the tagged error.

export interface DocDeps {
  docs: DocumentRepository
  comments: DocCommentRepository
  projects: ProjectRepository
  workspaces: WorkspaceRepository
  /** What the use-cases tell others after a write; the no-op default when not given (M4 S11). */
  hooks?: DocHooksShape
  /** Defaults to DOCS_PER_WORKSPACE_MAX. */
  maxDocsPerWorkspace?: number
  /** Epoch ms; defaults to Date.now. */
  now?: () => number
  /** What the use-cases announce; dropped when not given. */
  docsEvents?: (workspaceId: string, change: Omit<DocsChange, 'scope'>) => void
}

type Services = Docs | DocCommentsPort | DocsLimits | DocWriteLock | Projects | Workspaces | LiveUpdates

const run = <A, E>(deps: DocDeps, effect: Effect.Effect<A, E, Services>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(
    docsPortsLayer(deps, { maxDocsPerWorkspace: deps.maxDocsPerWorkspace }),
    deps.hooks === undefined ? Layer.empty : Layer.succeed(DocHooks, deps.hooks),
    Layer.succeed(Projects, Projects.of(effectPort(Effect.succeed(deps.projects)))),
    workspacesLayer(deps.workspaces),
    liveUpdatesFrom({ revoke: () => {}, workspaceEvents: { publish: () => {} }, docsEvents: deps.docsEvents })
  )),
  Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
))

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** Validates `input` as the API does, before anything else; an invalid one rejects with `invalid`. */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(withoutUndefined(input), { errors: 'all' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

export const listDocs = (deps: DocDeps, actorId: string, slug: string, filter: DocFilter = {}): Promise<DocSummary[]> =>
  run(deps, UseCases.listDocs(actorId, slug, filter))

export const getDoc = (deps: DocDeps, actorId: string, slug: string, id: string): Promise<Doc> =>
  run(deps, UseCases.getDoc(actorId, slug, id))

export const createDoc = (deps: DocDeps, actorId: string, slug: string, input: CreateDocInput): Promise<Doc> =>
  run(deps, Effect.flatMap(decode(CreateDocPayload, input), data => UseCases.createDoc(actorId, slug, data)))

export const updateDoc = (deps: DocDeps, actorId: string, slug: string, id: string, input: UpdateDocInput): Promise<Doc> =>
  run(deps, Effect.flatMap(decode(UpdateDocPayload, input), patch => UseCases.updateDoc(actorId, slug, id, patch)))

export const deleteDoc = (deps: DocDeps, actorId: string, slug: string, id: string): Promise<void> =>
  run(deps, UseCases.deleteDoc(actorId, slug, id))

export const searchDocs = (deps: DocDeps, actorId: string, slug: string, query: string, filter: DocFilter = {}): Promise<DocSearchResult[]> =>
  run(deps, UseCases.searchDocs(actorId, slug, query, filter))

export const listRevisions = (deps: DocDeps, actorId: string, slug: string, id: string): Promise<DocRevisionSummary[]> =>
  run(deps, UseCases.listRevisions(actorId, slug, id))

export const getRevision = (deps: DocDeps, actorId: string, slug: string, id: string, revisionId: string): Promise<DocRevision> =>
  run(deps, UseCases.getRevision(actorId, slug, id, revisionId))

export const listDocComments = (deps: DocDeps, actorId: string, slug: string, docId: string): Promise<DocComment[]> =>
  run(deps, CommentUseCases.listDocComments(actorId, slug, docId))

export const addDocComment = (deps: DocDeps, actorId: string, slug: string, docId: string, input: DocCommentInput): Promise<DocComment> =>
  run(deps, Effect.flatMap(decode(DocCommentPayload, input), ({ body }) => CommentUseCases.addDocComment(actorId, slug, docId, body)))

export const editDocComment = (deps: DocDeps, actorId: string, slug: string, docId: string, commentId: string, input: DocCommentInput): Promise<DocComment> =>
  run(deps, Effect.flatMap(decode(DocCommentPayload, input), ({ body }) => CommentUseCases.editDocComment(actorId, slug, docId, commentId, body)))

export const deleteDocComment = (deps: DocDeps, actorId: string, slug: string, docId: string, commentId: string): Promise<void> =>
  run(deps, CommentUseCases.deleteDocComment(actorId, slug, docId, commentId))
