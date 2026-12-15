import { Cause, Clock, Effect } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { Projects } from '#layers/projects/server/domain/ports'
import { canDeleteProjects } from '#layers/projects/shared/projects'
import {
  DOC_DEPTH_MAX, REVISION_COALESCE_MS, SEARCH_QUERY_MAX, SEARCH_QUERY_MIN, SEARCH_RESULTS_MAX, snippetAround
} from '../../shared/domain'
import type { Doc, DocChanges, DocFilter, DocSearchResult, NewDocInput } from '../../shared/domain'
import { DocHooks, Docs, DocsLimits, DocWriteLock } from '../domain/ports'
import type { DocumentWrite, RevisionWrite } from '../domain/ports'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

/** The project must be of this workspace; visibility follows the projects service. */
const requireProject = Effect.fn(function* (workspaceId: string, projectId: string) {
  const project = yield* (yield* Projects).find(workspaceId, projectId, [])
  if (!project) {
    return yield* new NotFound({ message: 'Project not found' })
  }
  return project
})

const notFound = () => new NotFound({ message: 'Document not found' })

const requireDoc = Effect.fn(function* (workspaceId: string, id: string) {
  const doc = yield* (yield* Docs).find(workspaceId, id)
  if (!doc) {
    return yield* notFound()
  }
  return doc
})

/** Tells members' open apps that a document changed. */
export const announceDoc = (workspaceId: string, doc: { id: string, projectId: string | null }) =>
  Effect.flatMap(LiveUpdates, live => live.docsChanged(workspaceId, { documentId: doc.id, projectId: doc.projectId }))

/** Runs `effect` under the document write lock. */
const serialized = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flatMap(DocWriteLock, lock => lock.serialize(effect))

/**
 * The parent a document may go under: same workspace and same project, and shallow enough
 * that the subtree of height `height` still fits within DOC_DEPTH_MAX. When moving `selfId`,
 * the parent can't be it or one of its descendants.
 */
const checkParent = Effect.fn(function* (workspaceId: string, projectId: string | null, parentId: string, height: number, selfId?: string) {
  const parent = yield* (yield* Docs).find(workspaceId, parentId)
  if (!parent) {
    return yield* new NotFound({ message: 'Parent document not found' })
  }
  if (parent.projectId !== projectId) {
    return yield* new Invalid({ message: 'A sub-document must be in the same project as its parent' })
  }
  // Bounded walk: a deeper chain is already too deep, and a cycle can't loop forever.
  const chain = yield* (yield* Docs).chain(parentId, DOC_DEPTH_MAX + 1)
  if (selfId !== undefined && chain.includes(selfId)) {
    return yield* new Invalid({ message: 'A document can\'t go under itself or one of its sub-documents' })
  }
  if (chain.length + height > DOC_DEPTH_MAX) {
    return yield* new Invalid({ message: `Documents nest at most ${DOC_DEPTH_MAX} levels deep` })
  }
})

export const listDocs = Effect.fn('docs.list')(function* (actorId: string, slug: string, filter: DocFilter) {
  const { workspace } = yield* requireMember(actorId, slug)
  if (filter.projectId) {
    yield* requireProject(workspace.id, filter.projectId)
  }
  return yield* (yield* Docs).list(workspace.id, filter)
})

export const getDoc = Effect.fn('docs.get')(function* (actorId: string, slug: string, id: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* requireDoc(workspace.id, id)
})

/**
 * What a use-case caller (not the public API) may add to a write: `ideaId`, the idea an
 * accepted proposal comes from (M4 S1, D3). A write carrying it always records a new
 * revision, and no later write coalesces into that revision.
 */
export interface WriteOptions {
  ideaId?: string
}

/** Any member may. The workspace's documents are capped (DocsLimits). Records the first revision. */
export const createDoc = Effect.fn('docs.create')(function* (actorId: string, slug: string, data: NewDocInput, options: WriteOptions = {}) {
  const { workspace } = yield* requireMember(actorId, slug)
  const projectId = data.projectId ?? null
  if (projectId !== null) {
    yield* requireProject(workspace.id, projectId)
  }
  const { maxDocsPerWorkspace } = yield* DocsLimits
  const id = crypto.randomUUID()
  const created = yield* serialized(Effect.gen(function* () {
    const parentId = data.parentId ?? null
    if (parentId !== null) {
      yield* checkParent(workspace.id, projectId, parentId, 1)
    }
    const result = yield* (yield* Docs).create({
      id,
      workspaceId: workspace.id,
      projectId,
      parentId,
      kind: data.kind,
      title: data.title,
      body: data.body ?? '',
      authorId: actorId,
      ideaId: options.ideaId ?? null,
      at: yield* Clock.currentTimeMillis
    }, maxDocsPerWorkspace)
    if (result === 'full') {
      return yield* new Invalid({ message: `A workspace can have up to ${maxDocsPerWorkspace} documents. Delete some you no longer need first.` })
    }
    if (result === 'gone') {
      return yield* new NotFound({ message: parentId === null ? 'Project not found' : 'Parent document not found' })
    }
    return yield* requireDoc(workspace.id, id)
  }))
  yield* announceDoc(workspace.id, created)
  return created
})

/**
 * Any member may. A title or body change records a revision, or updates the actor's own
 * latest one if it is less than REVISION_COALESCE_MS old (never for a restore, never for a
 * write carrying `options.ideaId`, and never into a revision that carries an idea). A stale
 * `version` is a conflict; nothing changed is a no-op.
 */
export const updateDoc = Effect.fn('docs.update')(function* (actorId: string, slug: string, id: string, patch: DocChanges, options: WriteOptions = {}) {
  const { workspace } = yield* requireMember(actorId, slug)
  const { doc, changed } = yield* serialized(Effect.gen(function* () {
    const docs = yield* Docs
    const doc = yield* requireDoc(workspace.id, id)
    if (patch.version !== undefined && patch.version !== doc.version) {
      return yield* new Conflict({ message: 'This document changed since you opened it' })
    }
    const write: DocumentWrite = { authorId: actorId, at: yield* Clock.currentTimeMillis }
    if (patch.title !== undefined && patch.title !== doc.title) {
      write.title = patch.title
    }
    if (patch.body !== undefined && patch.body !== doc.body) {
      write.body = patch.body
    }
    if (patch.kind !== undefined && patch.kind !== doc.kind) {
      write.kind = patch.kind
    }
    if (patch.parentId !== undefined && patch.parentId !== doc.parentId) {
      if (patch.parentId !== null) {
        const height = yield* docs.height(doc.id, DOC_DEPTH_MAX + 1)
        yield* checkParent(workspace.id, doc.projectId, patch.parentId, height, doc.id)
      }
      write.parentId = patch.parentId
    }
    if (Object.keys(write).length === 2) {
      return { doc, changed: false }
    }
    let revision: RevisionWrite = { type: 'none' }
    if (write.title !== undefined || write.body !== undefined) {
      const text = { title: write.title ?? doc.title, body: write.body ?? doc.body }
      const latest = yield* docs.latestRevision(doc.id)
      const coalesce = !patch.restore && options.ideaId === undefined && latest !== undefined && latest.ideaId === null
        && latest.authorId === actorId && write.at - latest.createdAt < REVISION_COALESCE_MS
      revision = coalesce ? { type: 'coalesce', id: latest.id, ...text } : { type: 'insert', id: crypto.randomUUID(), ...text, ideaId: options.ideaId ?? null }
    }
    // Under the lock nothing else in this process writes documents; a cascade (a project or
    // workspace delete) may have removed it since it was read, and the guarded write is a
    // backstop should anything else ever move its version on.
    if (!(yield* docs.update(doc.id, doc.version, write, revision))) {
      return yield* ((yield* docs.find(workspace.id, doc.id)) ? new Conflict({ message: 'This document changed since you opened it' }) : notFound())
    }
    return { doc: yield* requireDoc(workspace.id, id), changed: true }
  }))
  if (changed) {
    yield* announceDoc(workspace.id, doc)
    if (doc.kind === 'spec' && doc.projectId !== null) {
      // Others (resurfacing, M4 S11) hear of it after the write: a hook never fails or blocks it,
      // so it is forked (detached), whatever the provider does with it. It starts at once and runs
      // until its first wait, so a provider that registers its work first has done so when the
      // write answers (tests need no sleep, R3-001).
      yield* Effect.forkDetach((yield* DocHooks).onUpdated({ ...doc, workspaceId: workspace.id }).pipe(
        Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[docs] the update hook of ${doc.id} failed`, cause))
      ), { startImmediately: true })
    }
  }
  return doc
})

/** The creator, or an owner or admin. One with sub-documents can't go. */
export const deleteDoc = Effect.fn('docs.delete')(function* (actorId: string, slug: string, id: string) {
  const { workspace, role } = yield* requireMember(actorId, slug)
  const deleted = yield* serialized(Effect.gen(function* () {
    const docs = yield* Docs
    const doc = yield* requireDoc(workspace.id, id)
    if (doc.createdBy?.id !== actorId && !canDeleteProjects(role)) {
      return yield* new Forbidden({ message: 'Only its author, owners and admins can delete this document' })
    }
    if (yield* docs.hasChildren(doc.id)) {
      return yield* new Conflict({ message: 'Move or delete its sub-documents first' })
    }
    if (!(yield* docs.delete(doc.id))) {
      return yield* notFound()
    }
    return doc
  }))
  yield* announceDoc(workspace.id, deleted)
})

/** Matches in titles and bodies (case-insensitive), title matches first, at most SEARCH_RESULTS_MAX. */
export const searchDocs = Effect.fn('docs.search')(function* (actorId: string, slug: string, rawQuery: string, filter: DocFilter) {
  const { workspace } = yield* requireMember(actorId, slug)
  const query = rawQuery.trim()
  if (query.length < SEARCH_QUERY_MIN || query.length > SEARCH_QUERY_MAX) {
    return yield* new Invalid({ message: `Search for ${SEARCH_QUERY_MIN} to ${SEARCH_QUERY_MAX} characters` })
  }
  if (filter.projectId) {
    yield* requireProject(workspace.id, filter.projectId)
  }
  const rows = yield* (yield* Docs).search(workspace.id, query, filter, SEARCH_RESULTS_MAX)
  return rows.map(({ body, ...summary }): DocSearchResult => ({ ...summary, snippet: snippetAround(body, query) }))
})

/** Newest first, without bodies. */
export const listRevisions = Effect.fn('docs.listRevisions')(function* (actorId: string, slug: string, id: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  const doc = yield* requireDoc(workspace.id, id)
  return yield* (yield* Docs).listRevisions(doc.id)
})

export const getRevision = Effect.fn('docs.getRevision')(function* (actorId: string, slug: string, id: string, revisionId: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  const doc: Doc = yield* requireDoc(workspace.id, id)
  const revision = yield* (yield* Docs).findRevision(doc.id, revisionId)
  if (!revision) {
    return yield* new NotFound({ message: 'Revision not found' })
  }
  return revision
})
