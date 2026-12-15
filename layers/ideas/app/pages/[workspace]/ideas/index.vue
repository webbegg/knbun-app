<script setup lang="ts">
import type { IdeaSummary } from '#layers/ideas/shared/domain'
import { asideOf, deckOf } from '#layers/ideas/app/utils/idea-display'
import { groupIdeas } from '#layers/ideas/app/utils/idea-groups'
import { canDecide } from '#layers/ideas/app/utils/idea-rights'
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { queryState } from '#layers/ui/app/utils/query-state'

defineOptions({ name: 'IdeasPage' })

/**
 * The Ideas view (M4 S8): the deck of proposals to decide, then every idea in groups (Needs your
 * answer, Evaluating, New, Proposed, Resolved, Archived), with search. `?idea=<id>` opens one in
 * the panel and `?q=` is the search.
 */
const { slug, data: shell } = useCurrentWorkspace()
const route = useRoute()
const queue = useIdeaQueue(slug)

const board = useIdeaBoardQuery(slug)
const q = computed(() => typeof route.query.q === 'string' ? route.query.q.trim() : '')
const search = useIdeaSearchQuery(slug, q)

const searching = computed(() => q.value !== '')
const pending = computed(() => searching.value ? search.isPending.value : board.isPending.value)
// A failed load with nothing to show is an error, never an empty workspace. A failed refetch keeps
// what was loaded and says it may be out of date.
const active = computed(() => searching.value ? search : board)
const loadState = computed(() => queryState({ data: active.value.data.value, error: active.value.error.value }))
const failure = computed(() => loadState.value === 'failed' || loadState.value === 'stale' ? ideaFailure(active.value.error.value) : null)
const retrying = computed(() => active.value.isLoading.value)
const retry = () => void active.value.refetch()
const summaries = computed(() => searching.value ? search.data.value ?? [] : board.data.value?.ideas ?? [])
const awaiting = computed(() => new Set((board.data.value?.details ?? []).filter(d => d.evaluation?.state === 'awaitingInput').map(d => d.id)))
const groups = computed(() => groupIdeas(summaries.value, awaiting.value))
const deck = computed(() => deckOf(board.data.value?.details ?? []))
const aside = computed(() => asideOf(board.data.value?.details ?? []))
const manage = computed(() => canDecide(shell.value?.role))

// The search box follows the URL; typing waits a moment before it asks the server.
const text = ref(q.value)
watch(q, (value) => {
  if (value !== text.value.trim()) text.value = value
})
let typing: ReturnType<typeof setTimeout> | undefined
watch(text, (value) => {
  clearTimeout(typing)
  typing = setTimeout(() => navigateTo({ query: { ...route.query, q: value.trim() || undefined } }, { replace: true }), 250)
})
onBeforeUnmount(() => clearTimeout(typing))

const selectedId = computed<string | null>({
  get: () => typeof route.query.idea === 'string' ? route.query.idea : null,
  set: value => navigateTo({ query: { ...route.query, idea: value ?? undefined } }, { replace: true })
})

// Deciding the last proposal removes the deck with the focus in it: move it to the first idea, else the search box.
const deckArea = useTemplateRef<{ $el?: Element }>('deckArea')
const listArea = useTemplateRef<HTMLElement>('listArea')
const searchInput = useTemplateRef<{ inputRef?: HTMLInputElement | null }>('searchInput')
watch(() => deck.value.length, (count, before) => {
  if (count > 0 || before === 0 || !deckArea.value?.$el?.contains(document.activeElement)) return
  void nextTick(() => (listArea.value?.querySelector<HTMLElement>('button') ?? searchInput.value?.inputRef)?.focus())
}, { flush: 'pre' })

useHead({ title: 'Ideas' })
// Notes saved on this device go out when the page opens.
onMounted(() => void queue.send())

/** The line under an idea's title: why a new one waits, why an archived one is archived, else the answer. */
const line = (idea: IdeaSummary): string | null =>
  idea.state === 'new' ? idea.evaluationNote : idea.state === 'archived' ? idea.archivedReason ?? idea.answer : idea.answer
</script>

<template>
  <UDashboardPanel id="ideas">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <AppBreadcrumb :items="[{ label: 'Ideas' }]" />
        </template>
        <template #right>
          <UButton
            :to="`/${slug}/ideas/new`"
            icon="i-lucide-lightbulb"
            label="Capture idea"
            size="sm"
            class="sm:hidden"
          />
          <UButton
            icon="i-lucide-lightbulb"
            label="Capture idea"
            size="sm"
            class="hidden sm:inline-flex"
            @click="openCaptureBox"
          >
            <template #trailing>
              <UKbd value="shift" />
              <UKbd value="C" />
            </template>
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl space-y-8 py-4">
        <UInput
          ref="searchInput"
          v-model="text"
          icon="i-lucide-search"
          placeholder="Search ideas"
          aria-label="Search ideas"
          class="w-full"
        />

        <IdeaQueueList :can-edit="false" />

        <div
          v-if="pending"
          class="space-y-2"
        >
          <USkeleton
            v-for="i in 4"
            :key="i"
            class="h-10 w-full"
          />
        </div>

        <UEmpty
          v-else-if="loadState === 'failed' && failure"
          icon="i-lucide-circle-alert"
          :title="searching ? 'Could not search ideas' : 'Could not load ideas'"
          :description="failure.description"
          :actions="[{ label: 'Retry', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'subtle', loading: retrying, onClick: retry }]"
        />

        <template v-else>
          <UAlert
            v-if="loadState === 'stale' && failure"
            role="alert"
            icon="i-lucide-circle-alert"
            color="warning"
            variant="subtle"
            :title="searching ? 'Could not refresh the search' : 'Could not refresh ideas'"
            :description="`${failure.description} Showing what was loaded before.`"
            :actions="[{ label: 'Retry', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'subtle', loading: retrying, onClick: retry }]"
          />

          <IdeaDeck
            v-if="!searching && deck.length"
            ref="deckArea"
            :entries="deck"
            :can-decide="manage"
            @open-idea="id => selectedId = id"
          />

          <IdeaKeepList :except="selectedId" />

          <IdeaAsideTray
            v-if="!searching"
            :entries="aside"
            :can-decide="manage"
            @open-idea="id => selectedId = id"
          />

          <UEmpty
            v-if="groups.length === 0 && searching"
            icon="i-lucide-search-x"
            title="No ideas match"
            :description="`Nothing matches “${q}”.`"
            :actions="[{ label: 'Clear search', color: 'neutral', variant: 'subtle', onClick: () => { text = '' } }]"
          />
          <UEmpty
            v-else-if="groups.length === 0"
            icon="i-lucide-lightbulb"
            title="No ideas yet"
            description="Capture a note and the links that go with it. knbun reads them, compares them with your projects and proposes what to do."
          />

          <div
            v-if="groups.length"
            ref="listArea"
            class="space-y-8"
          >
            <section
              v-for="group in groups"
              :key="group.key"
              :aria-labelledby="`group-${group.key}`"
            >
              <h2
                :id="`group-${group.key}`"
                class="flex items-center gap-2 pb-2 text-small font-medium text-highlighted"
              >
                <UIcon
                  :name="group.icon"
                  class="size-4 text-muted"
                />
                {{ group.label }}
                <span class="font-mono text-muted">{{ group.ideas.length }}</span>
              </h2>
              <ul>
                <li
                  v-for="idea in group.ideas"
                  :key="idea.id"
                >
                  <button
                    type="button"
                    class="flex w-full items-start gap-3 rounded-md px-3 py-2 text-start transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-elevated/60"
                    @click="selectedId = idea.id"
                  >
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-small text-highlighted">{{ idea.title }}</span>
                      <span
                        v-if="line(idea)"
                        class="block truncate text-mini text-muted"
                      >{{ line(idea) }}</span>
                    </span>
                    <span class="shrink-0 text-mini text-muted">{{ formatRelativeTime(idea.updatedAt) }}</span>
                  </button>
                </li>
              </ul>
            </section>
          </div>
        </template>
      </div>

      <IdeaPanel v-model:idea-id="selectedId" />
    </template>
  </UDashboardPanel>
</template>
