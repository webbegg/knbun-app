import { Effect, Layer, Semaphore } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { DOCS_PER_WORKSPACE_MAX } from '../../shared/domain'
import { DocCommentsPort, Docs, DocsLimits, DocWriteLock } from '../domain/ports'
import type { DocCommentRepository, DocumentRepository } from '../domain/ports'
import { createDocCommentRepository } from './comment-repository'
import { createDocumentRepository } from './document-repository'

/**
 * The one lock for document writes in this process. Module-level on purpose: its identity
 * must not depend on how or how often a Layer is built (the HTTP API and the MCP server
 * both write documents). An interactive transaction is no substitute: libsql on a local
 * file or `:memory:` has one connection, and two transactions there collide. knbun runs
 * as one process; several would need conditional SQL guards instead.
 */
const documentWrites = Semaphore.makeUnsafe(1)

/** Serializes document writes through the module-level lock. */
export const DocWriteLockLive = Layer.succeed(DocWriteLock, DocWriteLock.of({
  serialize: effect => documentWrites.withPermits(1)(effect)
}))

export const DocsLimitsLive = Layer.succeed(DocsLimits, DocsLimits.of({ maxDocsPerWorkspace: DOCS_PER_WORKSPACE_MAX }))

/** The live docs services, over the app's database. */
export const DocsPortsLive = Layer.mergeAll(
  Layer.effect(Docs, Effect.map(Effect.service(Db), db => Docs.of(effectPort(Effect.map(db.client, createDocumentRepository))))),
  Layer.effect(DocCommentsPort, Effect.map(Effect.service(Db), db => DocCommentsPort.of(effectPort(Effect.map(db.client, createDocCommentRepository))))),
  DocsLimitsLive,
  DocWriteLockLive
)

/** Over a given repository, for the use-case tests (`usecases/testing.ts`). */
export const docsPortsLayer = (repositories: { docs: DocumentRepository, comments: DocCommentRepository }, limits: { maxDocsPerWorkspace?: number } = {}) => Layer.mergeAll(
  Layer.succeed(Docs, Docs.of(effectPort(Effect.succeed(repositories.docs)))),
  Layer.succeed(DocCommentsPort, DocCommentsPort.of(effectPort(Effect.succeed(repositories.comments)))),
  Layer.succeed(DocsLimits, DocsLimits.of({ maxDocsPerWorkspace: limits.maxDocsPerWorkspace ?? DOCS_PER_WORKSPACE_MAX })),
  DocWriteLockLive
)
