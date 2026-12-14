import { Schema } from 'effect'

/** What a document is for. `guidance` documents are standing instructions for agents and people. */
export const DOC_KINDS = [
  { value: 'spec', label: 'Spec', icon: 'i-lucide-file-check' },
  { value: 'decision', label: 'Decision', icon: 'i-lucide-scale' },
  { value: 'research', label: 'Research', icon: 'i-lucide-microscope' },
  { value: 'guidance', label: 'Guidance', icon: 'i-lucide-compass' },
  { value: 'note', label: 'Note', icon: 'i-lucide-sticky-note' },
  { value: 'pitch', label: 'Pitch', icon: 'i-lucide-lightbulb' }
] as const
export type DocKind = typeof DOC_KINDS[number]['value']
export const DOC_KIND_VALUES = DOC_KINDS.map(kind => kind.value) as [DocKind, ...DocKind[]]

/** A top-level document has depth 1. */
export const DOC_DEPTH_MAX = 5
export const DOCS_PER_WORKSPACE_MAX = 2000
export const DOC_TITLE_MAX = 200
export const DOC_BODY_MAX = 100_000
/** An author's saves within this long of their latest revision's creation update that revision. */
export const REVISION_COALESCE_MS = 10 * 60 * 1000
export const SEARCH_QUERY_MIN = 2
export const SEARCH_QUERY_MAX = 100
export const SEARCH_RESULTS_MAX = 20
export const SNIPPET_MAX = 200

export const DocKindSchema = Schema.Literals(DOC_KIND_VALUES)

/** Who wrote something; null once their account is gone. `kind` sets agent edits apart. */
export const DocAuthor = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(['human', 'agent'])
})
export type DocAuthor = typeof DocAuthor.Type

/** A document in a list: everything but its body. */
export const DocSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  kind: DocKindSchema,
  /** Null for a workspace-level document. */
  projectId: Schema.NullOr(Schema.String),
  parentId: Schema.NullOr(Schema.String),
  /** Send it back with an update to refuse overwriting someone else's change. */
  version: Schema.Number,
  /** Epoch milliseconds. */
  updatedAt: Schema.Number,
  updatedBy: Schema.NullOr(DocAuthor)
})
export type DocSummary = typeof DocSummary.Type
export const DocSummaries = Schema.mutable(Schema.Array(DocSummary))

export const Doc = Schema.Struct({
  ...DocSummary.fields,
  /** Markdown. */
  body: Schema.String,
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  createdBy: Schema.NullOr(DocAuthor)
})
export type Doc = typeof Doc.Type

/** A search hit: the summary plus a piece of the body around the first match. */
export const DocSearchResult = Schema.Struct({ ...DocSummary.fields, snippet: Schema.String })
export type DocSearchResult = typeof DocSearchResult.Type
export const DocSearchResults = Schema.mutable(Schema.Array(DocSearchResult))

/** The idea a revision came from (M4 S1, D3). */
export const DocRevisionIdea = Schema.Struct({ id: Schema.String, title: Schema.String })
export type DocRevisionIdea = typeof DocRevisionIdea.Type

/** A revision in the history: no body, so the list stays small. */
export const DocRevisionSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  author: Schema.NullOr(DocAuthor),
  /** The idea whose accepted proposal wrote it; null for a person's own edit. */
  idea: Schema.NullOr(DocRevisionIdea),
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  /** Epoch milliseconds of its last coalesced save. */
  updatedAt: Schema.Number
})
export type DocRevisionSummary = typeof DocRevisionSummary.Type
export const DocRevisionSummaries = Schema.mutable(Schema.Array(DocRevisionSummary))

export const DocRevision = Schema.Struct({ ...DocRevisionSummary.fields, body: Schema.String })
export type DocRevision = typeof DocRevision.Type

export const DOC_COMMENT_MAX = 10_000

export const DocComment = Schema.Struct({
  id: Schema.String,
  documentId: Schema.String,
  author: Schema.NullOr(DocAuthor),
  /** Markdown. */
  body: Schema.String,
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  /** Epoch milliseconds of the last edit, or null. */
  editedAt: Schema.NullOr(Schema.Number)
})
export type DocComment = typeof DocComment.Type
export const DocComments = Schema.mutable(Schema.Array(DocComment))

export const DocCommentPayload = Schema.Struct({
  body: Schema.Trim.check(
    Schema.isMinLength(1, { message: 'Write a comment' }),
    Schema.isMaxLength(DOC_COMMENT_MAX, { message: `Use at most ${DOC_COMMENT_MAX} characters` })
  )
})
export type DocCommentInput = typeof DocCommentPayload.Encoded

// Request schemas. Optional fields are `optionalKey` (absent, never undefined): JSON has no undefined.
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const Title = Schema.Trim.check(
  Schema.isMinLength(1, { message: 'Enter a title' }),
  Schema.isMaxLength(DOC_TITLE_MAX, { message: `Use at most ${DOC_TITLE_MAX} characters` })
)
const Body = Schema.String.check(Schema.isMaxLength(DOC_BODY_MAX, { message: `Use at most ${DOC_BODY_MAX} characters` }))
const Version = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))

export const CreateDocPayload = Schema.Struct({
  title: Title,
  body: Schema.optionalKey(Body),
  kind: DocKindSchema,
  /** Absent or null: a workspace-level document. */
  projectId: Schema.optionalKey(Schema.NullOr(Id)),
  parentId: Schema.optionalKey(Schema.NullOr(Id))
})
export type CreateDocInput = typeof CreateDocPayload.Encoded
export type NewDocInput = typeof CreateDocPayload.Type

const changesSomething = Schema.makeFilter((patch: { title?: unknown, body?: unknown, kind?: unknown, parentId?: unknown }) =>
  ['title', 'body', 'kind', 'parentId'].some(key => key in patch) || 'Nothing to update')
const restoreSendsText = Schema.makeFilter((patch: { restore?: true, title?: unknown, body?: unknown }) =>
  !patch.restore || (patch.title !== undefined && patch.body !== undefined) || 'A restore sends the revision\'s title and body')

export const UpdateDocPayload = Schema.Struct({
  title: Schema.optionalKey(Title),
  body: Schema.optionalKey(Body),
  kind: Schema.optionalKey(DocKindSchema),
  /** Moves it; null moves it to the top level. */
  parentId: Schema.optionalKey(Schema.NullOr(Id)),
  /** The version it was opened at; a mismatch is a conflict. Absent: always applies. */
  version: Schema.optionalKey(Version),
  /** Restoring a revision: always recorded as a new revision. */
  restore: Schema.optionalKey(Schema.Literal(true))
}).check(changesSomething, restoreSendsText)
export type UpdateDocInput = typeof UpdateDocPayload.Encoded
export type DocChanges = typeof UpdateDocPayload.Type

/**
 * Which documents a list or search covers: every one of the workspace (`projectId` absent),
 * only workspace-level ones (null), or one project's. `kind` narrows any of these.
 */
export interface DocFilter {
  projectId?: string | null
  kind?: DocKind
}

/** A guidance document as an agent's briefing lists it. */
export interface GuidanceRef {
  id: string
  title: string
  origin: 'workspace' | 'project'
}

const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title)

/**
 * The guidance that applies inside a project: the workspace's, then the project's (which
 * wins where they conflict), each by title. Other kinds are left out.
 */
export function effectiveGuidance(
  workspaceDocs: readonly Pick<DocSummary, 'id' | 'title' | 'kind'>[],
  projectDocs: readonly Pick<DocSummary, 'id' | 'title' | 'kind'>[]
): GuidanceRef[] {
  const guidance = (docs: typeof workspaceDocs, origin: GuidanceRef['origin']) => docs
    .filter(doc => doc.kind === 'guidance')
    .sort(byTitle)
    .map(({ id, title }) => ({ id, title, origin }))
  return [...guidance(workspaceDocs, 'workspace'), ...guidance(projectDocs, 'project')]
}

/** `query` for a SQL `LIKE … ESCAPE '\'` that matches it anywhere, `%` and `_` literally. */
export function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, char => `\\${char}`)}%`
}

/**
 * At most SNIPPET_MAX characters of `body` around the first case-insensitive match of
 * `query`, or its start when only the title matched.
 */
export function snippetAround(body: string, query: string): string {
  const at = body.toLowerCase().indexOf(query.toLowerCase())
  if (at < 0 || body.length <= SNIPPET_MAX) {
    return body.slice(0, SNIPPET_MAX)
  }
  const start = Math.max(0, Math.min(at - Math.floor((SNIPPET_MAX - query.length) / 2), body.length - SNIPPET_MAX))
  return body.slice(start, start + SNIPPET_MAX)
}
