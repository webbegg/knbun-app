import type { MaybeRefOrGetter } from 'vue'
import type { CreateDocInput, Doc, DocCommentInput, UpdateDocInput } from '#layers/docs/shared/domain'

export const docKeys = {
  /** Everything docs; live docs changes and workspace changes (a project deleted) refresh it. */
  root: (slug: string) => ['docs', slug] as const,
  /** `projectId`: a project's id, `none` for workspace-level ones, or all. */
  list: (slug: string, projectId: string | undefined) => [...docKeys.root(slug), 'list', projectId ?? 'all'] as const,
  detail: (slug: string, id: string) => [...docKeys.root(slug), 'detail', id] as const,
  revisions: (slug: string, id: string) => [...docKeys.root(slug), 'revisions', id] as const,
  revision: (slug: string, id: string, revisionId: string) => [...docKeys.root(slug), 'revision', id, revisionId] as const,
  comments: (slug: string, id: string) => [...docKeys.root(slug), 'comments', id] as const
}

const docParams = (slug: MaybeRefOrGetter<string>, docId: MaybeRefOrGetter<string>) => ({ slug: toValue(slug), docId: toValue(docId) })

/** Summaries (no bodies): one project's (`projectId`), workspace-level ones (`none`), or all. */
export function useDocsQuery(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string | undefined>, enabled: MaybeRefOrGetter<boolean> = true) {
  const api = useApiClient()
  return useQuery({
    key: () => docKeys.list(toValue(slug), toValue(projectId)),
    enabled: () => toValue(enabled),
    query: () => {
      const project = toValue(projectId)
      return api.docs.list({ params: { slug: toValue(slug) }, query: project === undefined ? {} : { projectId: project } })
    }
  })
}

export function useDocQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => docKeys.detail(toValue(slug), toValue(id)),
    query: () => api.docs.get({ params: docParams(slug, id) })
  })
}

export function useDocRevisionsQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean>) {
  const api = useApiClient()
  return useQuery({
    key: () => docKeys.revisions(toValue(slug), toValue(id)),
    query: () => api.docs.listRevisions({ params: docParams(slug, id) }),
    enabled: () => toValue(enabled)
  })
}

export function useDocRevisionQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>, revisionId: MaybeRefOrGetter<string | null>) {
  const api = useApiClient()
  return useQuery({
    key: () => docKeys.revision(toValue(slug), toValue(id), toValue(revisionId) ?? ''),
    query: () => api.docs.getRevision({ params: { ...docParams(slug, id), revisionId: toValue(revisionId) ?? '' } }),
    enabled: () => toValue(revisionId) !== null
  })
}

export function useDocCommentsQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => docKeys.comments(toValue(slug), toValue(id)),
    query: () => api.docs.listComments({ params: docParams(slug, id) })
  })
}

/** Create, save and delete. A save puts the returned document (with its new version) in the cache. */
export function useDocMutations(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: docKeys.root(toValue(slug)) })
  const remember = (doc: Doc) => queryCache.setQueryData(docKeys.detail(toValue(slug), doc.id), doc)

  const create = useMutation({
    mutation: (input: CreateDocInput) => api.docs.create({ params: { slug: toValue(slug) }, payload: input }),
    onSuccess: remember,
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateDocInput }) => api.docs.update({ params: docParams(slug, id), payload: patch }),
    onSuccess: remember,
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => api.docs.delete({ params: docParams(slug, id) }),
    onSettled: refresh
  })

  return { create, update, remove }
}

export function useDocCommentMutations(slug: MaybeRefOrGetter<string>, docId: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: docKeys.comments(toValue(slug), toValue(docId)) })
  const comment = (commentId: string) => ({ ...docParams(slug, docId), commentId })

  const add = useMutation({
    mutation: (input: DocCommentInput) => api.docs.addComment({ params: docParams(slug, docId), payload: input }),
    onSettled: refresh
  })
  const edit = useMutation({
    mutation: ({ id, body }: { id: string, body: string }) => api.docs.editComment({ params: comment(id), payload: { body } }),
    onSettled: refresh
  })
  const remove = useMutation({
    mutation: (id: string) => api.docs.deleteComment({ params: comment(id) }),
    onSettled: refresh
  })

  return { add, edit, remove }
}
