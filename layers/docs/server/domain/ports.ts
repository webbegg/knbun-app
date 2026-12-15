import { Context, Effect } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { Doc, DocComment, DocFilter, DocKind, DocRevision, DocRevisionSummary, DocSummary } from '../../shared/domain'

export interface NewDocument {
  id: string
  workspaceId: string
  projectId: string | null
  parentId: string | null
  kind: DocKind
  title: string
  body: string
  authorId: string
  /** The idea it comes from, recorded on its first revision (M4 S1). */
  ideaId?: string | null
  /** Epoch ms, from the use-case's clock. */
  at: number
}

/** What an update writes. Only the fields given change. */
export interface DocumentWrite {
  title?: string
  body?: string
  kind?: DocKind
  parentId?: string | null
  authorId: string
  at: number
}

/**
 * The revision an update records: a new one, the latest one updated in place, or none.
 * `title` and `body` are the document's text after the update.
 */
export type RevisionWrite
  = | { type: 'insert', id: string, title: string, body: string, ideaId?: string | null }
    | { type: 'coalesce', id: string, title: string, body: string }
    | { type: 'none' }

/** The latest revision, as coalescing needs it. */
export interface LatestRevision {
  id: string
  authorId: string | null
  /** A revision that carries an idea is never coalesced into (M4 S1). */
  ideaId: string | null
  createdAt: number
}

/** A search hit before its snippet is cut. */
export type DocSearchRow = DocSummary & { body: string }

/**
 * Documents and their revisions. Reads made to decide a write happen under DocWriteLock;
 * every write is one batch (the document row and its revision together).
 */
export interface DocumentRepository {
  list(workspaceId: string, filter: DocFilter): Promise<DocSummary[]>
  find(workspaceId: string, id: string): Promise<Doc | undefined>
  /** `id` and its ancestors, nearest first, at most `limit` of them. */
  chain(id: string, limit: number): Promise<string[]>
  /** Levels in the subtree under `id`, itself included (a leaf is 1), counted up to `limit`. */
  height(id: string, limit: number): Promise<number>
  hasChildren(id: string): Promise<boolean>
  latestRevision(documentId: string): Promise<LatestRevision | undefined>
  /**
   * Adds the document and its first revision unless the workspace already has `max`
   * documents (`full`, checked in the same statement), or its project or parent is gone (`gone`).
   */
  create(document: NewDocument, max: number): Promise<'created' | 'full' | 'gone'>
  /**
   * Writes the change and its revision in one batch, only while the document is still at
   * `version` (it then goes to `version + 1`). False if it is gone or moved on.
   */
  update(id: string, version: number, write: DocumentWrite, revision: RevisionWrite): Promise<boolean>
  /** False if it was already gone. */
  delete(id: string): Promise<boolean>
  /** Title matches first, then the most recently updated, at most `limit`. */
  search(workspaceId: string, query: string, filter: DocFilter, limit: number): Promise<DocSearchRow[]>
  /** Newest first. */
  listRevisions(documentId: string): Promise<DocRevisionSummary[]>
  findRevision(documentId: string, id: string): Promise<DocRevision | undefined>
}

export interface DocCommentRepository {
  /** Oldest first. */
  list(documentId: string): Promise<DocComment[]>
  find(documentId: string, id: string): Promise<DocComment | undefined>
  /** Undefined if the document went meanwhile. */
  create(comment: { id: string, documentId: string, authorId: string, body: string, at: number }): Promise<DocComment | undefined>
  /** Only the author's own comment changes; undefined if there is none. */
  edit(id: string, authorId: string, body: string, at: number): Promise<DocComment | undefined>
  /** Only the author's own comment goes; false if there is none. */
  delete(id: string, authorId: string): Promise<boolean>
}

// The same ports for Effect use-cases. A database failure is a defect.
export class Docs extends Context.Service<Docs, Effectful<DocumentRepository>>()('knbun/docs/Docs') {}
export class DocCommentsPort extends Context.Service<DocCommentsPort, Effectful<DocCommentRepository>>()('knbun/docs/DocComments') {}

/** A document just updated, with the workspace it is in. */
export type UpdatedDoc = Doc & { workspaceId: string }

/**
 * What the docs layer tells others after a write (M4 S11, D2), so docs never imports them. The
 * ideas layer provides it; by default every hook does nothing. A hook forks its work: it never
 * blocks or fails the write that reported it (the use-case also guards against a hook that fails).
 *
 * Contract for providers: the use-case starts the hook at once, so everything up to the hook's
 * first wait runs before the write answers. Do only cheap bookkeeping there (register, fork);
 * never compute or do I/O synchronously.
 */
export interface DocHooksShape {
  /** A `spec` document of a project changed (its title, body or kind) and the write is committed. */
  readonly onUpdated: (doc: UpdatedDoc) => Effect.Effect<void>
}

export class DocHooks extends Context.Reference<DocHooksShape>('knbun/docs/DocHooks', {
  defaultValue: (): DocHooksShape => ({ onUpdated: () => Effect.void })
}) {}

/** Limits a test may lower. */
export class DocsLimits extends Context.Service<DocsLimits, { readonly maxDocsPerWorkspace: number }>()('knbun/docs/DocsLimits') {}

/** Serializes document writes: the reads that decide a write and the write itself run under it. */
export class DocWriteLock extends Context.Service<DocWriteLock, {
  readonly serialize: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}>()('knbun/docs/DocWriteLock') {}
