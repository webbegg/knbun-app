import type { InjectionKey, MaybeRefOrGetter, Ref } from 'vue'
import type { Card } from '#layers/boards/shared/card'
import { formatRefTargets, REF_TARGETS_MAX } from '#layers/boards/shared/refs'
import type { ResolvedRef } from '#layers/boards/shared/refs'
import { boardKeys } from '#layers/boards/app/composables/useBoards'
import { refKeyOf, refTargetsOf } from '#layers/boards/app/utils/ref-display'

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
    query: async () => {
      const all = targets.value
      const answers: ResolvedRef[] = []
      for (let i = 0; i < all.length; i += REF_TARGETS_MAX) {
        answers.push(...await api.boards.refs({ params: { slug: toValue(slug) }, query: { targets: formatRefTargets(all.slice(i, i + REF_TARGETS_MAX)) } }))
      }
      return new Map(answers.map(r => [refKeyOf(r), r]))
    },
    refetchOnWindowFocus: false
  })
  return data
}
