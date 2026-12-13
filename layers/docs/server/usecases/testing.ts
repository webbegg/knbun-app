import { Clock, Effect, Layer, Schema, SchemaIssue } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import { effectPort } from '#layers/core/server/db/port'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { Projects } from '#layers/projects/server/domain/ports'
import type { ProjectRepository } from '#layers/projects/server/domain/ports'
import { withoutUndefined } from '#layers/issues/shared/domain'
import { CreateDocPayload, UpdateDocPayload } from '../../shared/domain'
import type { CreateDocInput, Doc, DocFilter, DocRevision, DocRevisionSummary, DocSearchResult, DocSummary, UpdateDocInput } from '../../shared/domain'
import type { Docs, DocsLimits, DocumentRepository, DocWriteLock } from '../domain/ports'
import { docsPortsLayer } from '../infrastructure/docs-layer'
import * as UseCases from './docs'

// The docs use-cases as Promises over test repositories, with `(deps, ...args)`
// signatures, for the use-case tests. Failures reject as the tagged error.

export interface DocDeps {
  docs: DocumentRepository
  projects: ProjectRepository
  workspaces: WorkspaceRepository
  /** Defaults to DOCS_PER_WORKSPACE_MAX. */
  maxDocsPerWorkspace?: number
  /** Epoch ms; defaults to Date.now. */
  now?: () => number
}

type Services = Docs | DocsLimits | DocWriteLock | Projects | Workspaces

const run = <A, E>(deps: DocDeps, effect: Effect.Effect<A, E, Services>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(
    docsPortsLayer(deps.docs, { maxDocsPerWorkspace: deps.maxDocsPerWorkspace }),
    Layer.succeed(Projects, Projects.of(effectPort(Effect.succeed(deps.projects)))),
    workspacesLayer(deps.workspaces)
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

export const deleteDoc = (deps: DocDeps, actorId: string, slug: string, id: string): Promise<Doc> =>
  run(deps, UseCases.deleteDoc(actorId, slug, id))

export const searchDocs = (deps: DocDeps, actorId: string, slug: string, query: string, filter: DocFilter = {}): Promise<DocSearchResult[]> =>
  run(deps, UseCases.searchDocs(actorId, slug, query, filter))

export const listRevisions = (deps: DocDeps, actorId: string, slug: string, id: string): Promise<DocRevisionSummary[]> =>
  run(deps, UseCases.listRevisions(actorId, slug, id))

export const getRevision = (deps: DocDeps, actorId: string, slug: string, id: string, revisionId: string): Promise<DocRevision> =>
  run(deps, UseCases.getRevision(actorId, slug, id, revisionId))
