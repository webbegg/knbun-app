import type { MaybeRefOrGetter } from 'vue'
import { docKeys } from '#layers/docs/app/composables/useDocs'
import type { AcceptProposalInput, AsideDraft, AsideProposalInput, IdeaDetail, IdeaSummary, KeepGuidanceInput, RejectProposalInput } from '#layers/ideas/shared/domain'
import { keepOffersFor, saveKeepOffers } from '#layers/ideas/app/utils/keep-offer'
import type { HeldOffers, KeepOffer } from '#layers/ideas/app/utils/keep-offer'
import { assembleDetails, boardFetchPlan, createBoardHints } from '#layers/ideas/app/utils/board-refresh'

/**
 * What each workspace's next board fetch must load again. Live changes narrow it to the ideas they
 * name; everything else (this tab's actions, resyncs, workspace changes) asks for every detail.
 * Module scope is safe: the app is client-only, one user per tab.
 */
export const boardHints = createBoardHints()

/** Refresh every idea query, the board loading every detail again. */
export function refreshIdeas(queryCache: ReturnType<typeof useQueryCache>, slug: string) {
  boardHints.all(slug)
  return queryCache.invalidateQueries({ key: ideaKeys.root(slug) })
}

export const ideaKeys = {
  /** Everything ideas; live `ideas` changes and workspace changes refresh it. */
  root: (slug: string) => ['ideas', slug] as const,
  /** `q`: a search; empty is the whole list. */
  list: (slug: string, q: string) => [...ideaKeys.root(slug), 'list', q] as const,
  /** The whole list plus the detail of every idea that is evaluating or proposed: the deck and the sidebar badge read it. */
  board: (slug: string) => [...ideaKeys.root(slug), 'board'] as const,
  detail: (slug: string, id: string) => [...ideaKeys.root(slug), 'detail', id] as const,
  /** Under `root`, so a live `ideas` change refreshes the project page's suggestions too. */
  suggestions: (slug: string, projectId: string) => [...ideaKeys.root(slug), 'suggestions', projectId] as const
}

export interface IdeaBoard {
  ideas: IdeaSummary[]
  /** Evaluating and proposed ideas in full: they hold the proposals and the pending questions. */
  details: IdeaDetail[]
  /** The `boardHints` counter this board was fetched at: the next fetch loads what changed after it. */
  seen: number
}

/**
 * Every idea, plus the full detail of those still in play. A list does not carry proposals, so the
 * deck needs this. After a live change only the changed ideas' details are fetched again; the rest
 * are kept as loaded (see `boardFetchPlan`).
 */
export function useIdeaBoardQuery(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  return useQuery({
    key: () => ideaKeys.board(toValue(slug)),
    enabled: () => toValue(slug) !== '',
    query: async (): Promise<IdeaBoard> => {
      const params = { slug: toValue(slug) }
      const stored = queryCache.getQueryData<IdeaBoard>(ideaKeys.board(params.slug))
      const { hint, seen } = boardHints.begin(params.slug, stored?.seen)
      const ideas = await api.ideas.list({ params, query: {} })
      const active = ideas.filter(idea => idea.state === 'evaluating' || idea.state === 'proposed')
      const plan = boardFetchPlan(active, stored?.details, hint)
      const fetched = await Promise.all(plan.fetch.map(ideaId => api.ideas.get({ params: { ...params, ideaId } })))
      return { ideas, details: assembleDetails(active, plan.keep, fetched), seen }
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

/** The archived ideas resurfaced for a project (M4 S11); refetched on every live `ideas` change. */
export function useIdeaSuggestionsQuery(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => ideaKeys.suggestions(toValue(slug), toValue(projectId)),
    enabled: () => toValue(slug) !== '' && toValue(projectId) !== '',
    query: () => api.ideas.suggestions({ params: { slug: toValue(slug), projectId: toValue(projectId) } })
  })
}

/** Reopening a suggested idea for a project, or dismissing the suggestion. Each refreshes every idea query. */
export function useIdeaSuggestionActions(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => refreshIdeas(queryCache, toValue(slug))
  const params = (ideaId: string) => ({ slug: toValue(slug), projectId: toValue(projectId), ideaId })
  const reopen = useMutation({ mutation: (ideaId: string) => api.ideas.reopenSuggestion({ params: params(ideaId) }), onSettled: refresh })
  const dismiss = useMutation({ mutation: (ideaId: string) => api.ideas.dismissSuggestion({ params: params(ideaId) }), onSettled: refresh })
  return { reopen, dismiss }
}

const sessionStorageOf = (): Storage | undefined => {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

/**
 * The keep cards waiting for a click (M4 S10). Nothing becomes guidance without the person's say;
 * the cards themselves are kept for the tab (sessionStorage, per user), so a reload doesn't lose
 * them (backlog C1). They are read back once the app has hydrated, so the server render matches.
 */
export function useKeepOffers() {
  const held = useState<HeldOffers>('ideas:keep-offers', () => ({ owner: null, offers: [] }))
  const { user } = useUserSession()
  const userId = () => user.value?.id ?? null
  /** The held cards, made the current user's first (another account's are never shown or written). */
  const current = () => {
    const next = keepOffersFor(held.value, userId(), sessionStorageOf())
    if (next !== held.value) held.value = next
    return next
  }
  if (import.meta.client) onNuxtReady(current)
  const set = (change: (offers: KeepOffer[]) => KeepOffer[]) => {
    const { owner, offers } = current()
    if (owner === null) return
    held.value = { owner, offers: change(offers) }
    saveKeepOffers(sessionStorageOf(), owner, held.value.offers)
  }
  return {
    offers: computed(() => held.value.owner === userId() ? held.value.offers : []),
    add: (offer: KeepOffer) => set(offers => [...offers.filter(o => o.proposalId !== offer.proposalId), offer]),
    remove: (proposalId: string) => set(offers => offers.filter(o => o.proposalId !== proposalId))
  }
}

/**
 * Drafts of proposals brought back from the Aside tray (M4 S9). The server drops a draft when a
 * proposal returns, so the tray hands it over here and the card takes it when it opens.
 */
export function useRestoredDrafts() {
  const drafts = useState<Record<string, AsideDraft>>('ideas:restored-drafts', () => ({}))
  return {
    put: (proposalId: string, draft: AsideDraft) => { drafts.value = { ...drafts.value, [proposalId]: draft } },
    take: (proposalId: string): AsideDraft | null => {
      const draft = drafts.value[proposalId] ?? null
      if (draft) {
        const { [proposalId]: _taken, ...rest } = drafts.value
        drafts.value = rest
      }
      return draft
    }
  }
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
  const refresh = () => refreshIdeas(queryCache, toValue(slug))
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
  const reply = useMutation({
    mutation: ({ ideaId, proposalId, body }: { ideaId: string, proposalId: string, body: string }) =>
      api.ideas.reply({ params: proposal(ideaId, proposalId), payload: { body } }),
    onSettled: refresh
  })
  const aside = useMutation({
    mutation: ({ ideaId, proposalId, input }: { ideaId: string, proposalId: string, input: AsideProposalInput }) =>
      api.ideas.aside({ params: proposal(ideaId, proposalId), payload: input }),
    onSettled: refresh
  })
  const unaside = useMutation({
    mutation: ({ ideaId, proposalId }: { ideaId: string, proposalId: string }) => api.ideas.unaside({ params: proposal(ideaId, proposalId) }),
    onSettled: refresh
  })
  const keep = useMutation({
    mutation: ({ ideaId, proposalId, input }: { ideaId: string, proposalId: string, input: KeepGuidanceInput }) =>
      api.ideas.keep({ params: proposal(ideaId, proposalId), payload: input }),
    // Guidance is a document: its lists refresh with the docs layer's keys.
    onSettled: () => {
      void refresh()
      void queryCache.invalidateQueries({ key: docKeys.root(toValue(slug)) })
    }
  })
  const remove = useMutation({ mutation: (ideaId: string) => api.ideas.delete({ params: idea(ideaId) }), onSettled: refresh })
  return { evaluate, reopen, answer, accept, reject, reply, aside, unaside, keep, remove, refresh }
}
