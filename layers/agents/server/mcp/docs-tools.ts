import { Effect, Layer, Schema } from 'effect'
import { Toolkit } from 'effect/ai'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { Workspaces } from '#layers/workspace/server/domain/ports'
import type { Projects } from '#layers/projects/server/domain/ports'
import type { Docs, DocsLimits, DocWriteLock } from '#layers/docs/server/domain/ports'
import { createDoc, getDoc, listDocs, searchDocs, updateDoc } from '#layers/docs/server/usecases/docs'
import { CreateDocPayload, DOC_KINDS, DOC_KIND_VALUES, effectiveGuidance, UpdateDocPayload } from '#layers/docs/shared/domain'
import type { DocFilter } from '#layers/docs/shared/domain'
import { Invalid } from '#layers/core/shared/errors'
import { AgentSessions } from '../domain/ports'
import { attachSessionArtifact } from '../usecases/sessions'
import { answer, decode, load, McpUser, optional, text, tool } from './tooling'

/** What the document tools read and write through. */
type DocsToolServices = Workspaces | Projects | Docs | DocsLimits | DocWriteLock | Events | AgentSessions
  | Exclude<Effect.Services<ReturnType<typeof attachSessionArtifact>>, LiveUpdates>

/** The lines of the server instructions about documents. */
export const DOCS_INSTRUCTIONS = `Documents hold the team's specs, decisions, research, notes, pitches and guidance, for the workspace or for one project. Read guidance before you work: get_project lists the guidance that applies to a project (the project's wins where it conflicts with the workspace's), and get_doc reads one.
list_docs and search_docs find documents; create_doc writes a new one; update_doc changes one. Pass the version get_doc returned to update_doc, so you never overwrite someone else's newer edit.`

const kindInput = Schema.Literals(DOC_KIND_VALUES).annotate({ description: `One of: ${DOC_KINDS.map(k => k.value).join(', ')}` })
const projectInput = Schema.NullOr(Schema.String).annotate({ description: 'Project name; null or "none" for workspace-level documents only. Omit for all.' })

export const DocsTools = Toolkit.make(
  tool('list_docs', {
    title: 'List documents',
    description: 'Documents by title, without their bodies: every one of the workspace, workspace-level ones only (project null), or one project\'s. Read one with get_doc.',
    parameters: Schema.Struct({ project: optional(projectInput), kind: optional(kindInput) }),
    readOnly: true
  }),
  tool('get_doc', {
    title: 'Read a document',
    description: 'A document with its Markdown body and its version (pass the version to update_doc).',
    parameters: Schema.Struct({ id: text('The document id, from list_docs, search_docs or get_project') }),
    readOnly: true
  }),
  tool('search_docs', {
    title: 'Search documents',
    description: 'Documents whose title or body contains the query (2-100 characters, any case), title matches first, at most 20, each with a snippet of its body.',
    parameters: Schema.Struct({ query: Schema.String, project: optional(projectInput) }),
    readOnly: true
  }),
  tool('create_doc', {
    title: 'Create a document',
    description: 'Writes a new Markdown document, for the workspace or one project, optionally under a parent document (same project, at most 5 levels deep). Returns it with its id and version.',
    parameters: Schema.Struct({
      title: Schema.String,
      body: text('Markdown'),
      kind: kindInput,
      project: optional(text('Project name; omit for a workspace-level document')),
      parent: optional(text('Id of the parent document'))
    })
  }),
  tool('update_doc', {
    title: 'Update a document',
    description: 'Changes a document\'s title or body (the body is replaced whole). Pass the version from get_doc (or from your last update_doc, which returns the new one): if someone changed it since, nothing is saved and you are told to read it again.',
    parameters: Schema.Struct({
      id: Schema.String,
      title: optional(Schema.String),
      body: optional(text('Markdown; replaces the whole body')),
      version: optional(Schema.Int.annotate({ description: 'The version you read; omit to overwrite whatever is there' }))
    }),
    idempotent: true
  })
)

/** The guidance that applies inside a project, as `{ id, title, origin }`, the workspace's first. */
export const projectGuidance = Effect.fn('mcp.projectGuidance')(function* (userId: string, slug: string, projectId: string) {
  const [workspaceDocs, projectDocs] = yield* Effect.all([
    listDocs(userId, slug, { projectId: null, kind: 'guidance' }),
    listDocs(userId, slug, { projectId, kind: 'guidance' })
  ], { concurrency: 'unbounded' })
  return effectiveGuidance(workspaceDocs, projectDocs)
})

/** The document tools' handlers, each acting as the request's `McpUser`. */
export const DocsToolsLive = DocsTools.toLayer(Effect.gen(function* () {
  const services = yield* Effect.context<DocsToolServices>()
  // MCP clients have no tab, so their changes reach every open stream (origin null).
  const runtime = liveUpdatesOn(null).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  const asUser = <A, E>(use: (userId: string, sessionId: string | null) => Effect.Effect<A, E, Layer.Success<typeof runtime>>) =>
    answer(Effect.flatMap(McpUser, user => use(user.userId, user.sessionId)).pipe(Effect.provide(runtime)))

  return {
    list_docs: ({ project, kind }) => asUser(userId => Effect.gen(function* () {
      const { vocab, slug } = yield* load(userId)
      const filter: DocFilter = {
        ...project !== undefined && { projectId: vocab.project(project) },
        ...kind !== undefined && { kind }
      }
      return yield* listDocs(userId, slug, filter)
    })),

    get_doc: ({ id }) => asUser(userId => Effect.gen(function* () {
      const { slug } = yield* load(userId)
      return yield* getDoc(userId, slug, id.trim())
    })),

    search_docs: ({ query, project }) => asUser(userId => Effect.gen(function* () {
      const { vocab, slug } = yield* load(userId)
      return yield* searchDocs(userId, slug, query, project === undefined ? {} : { projectId: vocab.project(project) })
    })),

    create_doc: args => asUser((userId, sessionId) => Effect.gen(function* () {
      const { vocab, slug } = yield* load(userId)
      const data = yield* decode(CreateDocPayload, {
        title: args.title,
        body: args.body,
        kind: args.kind,
        projectId: args.project === undefined ? undefined : vocab.project(args.project),
        parentId: args.parent?.trim()
      })
      const kind = sessionId === null ? undefined : (yield* (yield* AgentSessions).find(sessionId))?.kind
      // An idea's evaluation writes only its research document, at the workspace level (M4 D23).
      if (kind === 'evaluation' && (data.kind !== 'research' || (data.projectId ?? null) !== null)) {
        return yield* new Invalid({ message: 'In an idea\'s evaluation you may create only a research document at the workspace level (no project)' })
      }
      const created = yield* createDoc(userId, slug, data)
      if (sessionId !== null && (kind === 'evaluation' || kind === 'research')) {
        // Attached at once: the document belongs to this session, and no other may submit or
        // propose with it (backlog A1, M5 S5).
        yield* attachSessionArtifact(sessionId, userId, slug, { kind: 'document', document: created.id, title: created.title })
      }
      return created
    })),

    update_doc: args => asUser(userId => Effect.gen(function* () {
      const { slug } = yield* load(userId)
      const patch = yield* decode(UpdateDocPayload, { title: args.title, body: args.body, version: args.version })
      return yield* updateDoc(userId, slug, args.id.trim(), patch)
    }))
  }
}))
