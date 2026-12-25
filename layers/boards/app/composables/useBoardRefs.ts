import type { InjectionKey, MaybeRefOrGetter, Ref } from 'vue'
import type { Card } from '#layers/boards/shared/card'
import { formatRefTargets } from '#layers/boards/shared/refs'
import type { ResolvedRef } from '#layers/boards/shared/refs'
import { boardKeys } from '#layers/boards/app/composables/useBoards'
import { refTargetsOf, resolveAllRefs } from '#layers/boards/app/utils/ref-display'

/** What the open board's ref cards point at, by `kind:targetId`; undefined while loading. */
export const BoardRefsKey: InjectionKey<Readonly<Ref<ReadonlyMap<string, ResolvedRef> | undefined>>> = Symbol('knbun:board-refs')

/**
 * Resolves every ref target on the board in one query (phase 2 S8, D12), REF_TARGETS_MAX per
 * request, under `boardKeys.refsAll` so live issue, docs and ideas changes refetch it.
 */
export function useBoardRefs(slug: MaybeRefOrGetter<string>, cards: MaybeRefOrGetter<ReadonlyArray<Card>>) {
  const api = useApiClient()
  const targets = computed(() => refTargetsOf(toValue(cards)))
  const key = computed(() => formatRefTargets(targets.value))
  const { data } = useQuery({
    key: () => boardKeys.refs(toValue(slug), key.value),
    enabled: () => targets.value.length > 0,
    query: () => resolveAllRefs(targets.value, chunk => api.boards.refs({ params: { slug: toValue(slug) }, query: { targets: chunk } })),
    // Adding or removing a ref changes the key: the other cards keep showing their targets meanwhile.
    placeholderData: (previous: ReadonlyMap<string, ResolvedRef> | undefined) => previous,
    refetchOnWindowFocus: false
  })
  return data
}
