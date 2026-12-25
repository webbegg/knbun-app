<script setup lang="ts">
import type { RefSearchHit } from '#layers/boards/shared/refs'
import { REF_QUERY_MAX } from '#layers/boards/shared/refs'
import { REF_KIND_LOOK } from '#layers/boards/app/utils/ref-display'

/** "Add reference" (phase 2 S8): searches the workspace's issues, documents and ideas over ref-search. */
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ pick: [hit: RefSearchHit] }>()
const { slug } = useCurrentWorkspace()
const api = useApiClient()

const term = ref('')
const hits = ref<RefSearchHit[]>([])
const loading = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let asked = 0

watch(open, (isOpen) => {
  if (isOpen) {
    term.value = ''
    hits.value = []
  }
})
watch(term, (value) => {
  clearTimeout(timer)
  const q = value.trim().slice(0, REF_QUERY_MAX)
  if (!q) {
    hits.value = []
    loading.value = false
    return
  }
  loading.value = true
  timer = setTimeout(async () => {
    const mine = ++asked
    try {
      const found = await api.boards.refSearch({ params: { slug: slug.value }, query: { q } })
      if (mine === asked) hits.value = found
    } catch {
      if (mine === asked) hits.value = []
    } finally {
      if (mine === asked) loading.value = false
    }
  }, 200)
})
onBeforeUnmount(() => clearTimeout(timer))

const groups = computed(() => (['issue', 'doc', 'idea'] as const).map(kind => ({
  id: kind,
  label: `${REF_KIND_LOOK[kind].label}s`,
  ignoreFilter: true,
  items: hits.value.filter(h => h.kind === kind).map(hit => ({
    id: `${hit.kind}:${hit.id}`,
    label: hit.label,
    suffix: hit.detail,
    icon: REF_KIND_LOOK[hit.kind].icon,
    onSelect: () => {
      open.value = false
      emit('pick', hit)
    }
  }))
})).filter(g => g.items.length > 0))
</script>

<template>
  <UModal
    v-model:open="open"
    title="Add reference"
    description="Point a card at an issue, document or idea"
    :ui="{ content: 'p-0', body: 'p-0 sm:p-0' }"
  >
    <template #content>
      <UCommandPalette
        v-model:search-term="term"
        data-ref-picker
        :groups="groups"
        :loading="loading"
        placeholder="Search issues, documents and ideas…"
        :empty="{ label: term.trim() ? 'Nothing found' : 'Type to search' }"
        class="h-80"
        @update:open="open = $event"
      />
    </template>
  </UModal>
</template>
