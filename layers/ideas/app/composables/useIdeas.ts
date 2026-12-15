import type { MaybeRefOrGetter } from 'vue'
import { docKeys } from '#layers/docs/app/composables/useDocs'
import type { AcceptProposalInput, IdeaDetail, IdeaSummary, RejectProposalInput } from '#layers/ideas/shared/domain'

export const ideaKeys = {
  /** Everything ideas; live `ideas` changes and workspace changes refresh it. */
  root: (slug: string) => ['ideas', slug] as const,
  /** `q`: a search; empty is the whole list. */
  list: (slug: string, q: string) => [...ideaKeys.root(slug), 'list', q] as const,
  /** The whole list plus the detail of every idea that is evaluating or proposed: the deck and the sidebar badge read it. */
  board: (slug: string) => [...ideaKeys.root(slug), 'board'] as const,
  detail: (slug: string, id: string) => [...ideaKeys.root(slug), 'detail', id] as const
}

export interface IdeaBoard {
  ideas: IdeaSummary[]
  /** Evaluating and proposed ideas in full: they hold the proposals and the pending questions. */
  details: IdeaDetail[]
}

/** Every idea, plus the full detail of those still in play. A list does not carry proposals, so the deck needs this. */
export function useIdeaBoardQuery(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => ideaKeys.board(toValue(slug)),
    enabled: () => toValue(slug) !== '',
    query: async (): Promise<IdeaBoard> => {
      const params = { slug: toValue(slug) }
      const ideas = await api.ideas.list({ params, query: {} })
      const active = ideas.filter(idea => idea.state === 'evaluating' || idea.state === 'proposed')
      const details = await Promise.all(active.map(idea => api.ideas.get({ params: { ...params, ideaId: idea.id } })))
      return { ideas, details }
    }
  })
}

/** A search over the title, the note and the references; off while `q` is empty. */
export function useIdeaSearchQuery(slug: MaybeRefOrGetter<string>, q: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => ideaKeys.list(toValue(slug), toValue(q)),
    enabled: () => toValue(slug) !== '' && toValue(q) !== '',
    query: () => api.ideas.list({ params: { slug: toValue(slug) }, query: { q: toValue(q) } })
  })
}

/** One idea with its references, proposals, evaluation and research document; off while `id` is null. */
export function useIdeaQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string | null>) {
  const api = useApiClient()
  return useQuery({
    key: () => ideaKeys.detail(toValue(slug), toValue(id) ?? ''),
    enabled: () => toValue(id) !== null,
    query: () => api.ideas.get({ params: { slug: toValue(slug), ideaId: toValue(id)! } })
  })
}

/** A document a proposal would change, as it is now. Shares the docs layer's cache entry; off while `id` is null (a new document). */
export function useProposalDocQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string | null>) {
  const api = useApiClient()
  return useQuery({
    key: () => docKeys.detail(toValue(slug), toValue(id) ?? ''),
    enabled: () => toValue(id) !== null,
    query: () => api.docs.get({ params: { slug: toValue(slug), docId: toValue(id)! } })
  })
}

/** Evaluating, answering, deciding and deleting. Each refreshes every idea query. */
export function useIdeaActions(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: ideaKeys.root(toValue(slug)) })
  const idea = (ideaId: string) => ({ slug: toValue(slug), ideaId })
  const proposal = (ideaId: string, proposalId: string) => ({ ...idea(ideaId), proposalId })

  const evaluate = useMutation({ mutation: (ideaId: string) => api.ideas.evaluate({ params: idea(ideaId) }), onSettled: refresh })
  const reopen = useMutation({ mutation: (ideaId: string) => api.ideas.reopen({ params: idea(ideaId) }), onSettled: refresh })
  const answer = useMutation({
    mutation: ({ ideaId, body }: { ideaId: string, body: string }) => api.ideas.answer({ params: idea(ideaId), payload: { body } }),
    onSettled: refresh
  })
  const accept = useMutation({
    mutation: ({ ideaId, proposalId, input }: { ideaId: string, proposalId: string, input: AcceptProposalInput }) =>
      api.ideas.accept({ params: proposal(ideaId, proposalId), payload: input }),
    onSettled: refresh
  })
  const reject = useMutation({
    mutation: ({ ideaId, proposalId, input }: { ideaId: string, proposalId: string, input: RejectProposalInput }) =>
      api.ideas.reject({ params: proposal(ideaId, proposalId), payload: input }),
    onSettled: refresh
  })
  const remove = useMutation({ mutation: (ideaId: string) => api.ideas.delete({ params: idea(ideaId) }), onSettled: refresh })
  return { evaluate, reopen, answer, accept, reject, remove, refresh }
}
