<script setup lang="ts">
import { deckReducer, emptyDeck, pagerOf } from '#layers/ideas/app/utils/deck-pager'
import type { DeckAction } from '#layers/ideas/app/utils/deck-pager'
import type { DeckCard } from '#layers/ideas/app/utils/idea-display'
import { typingTarget } from '#layers/ui/app/utils/commands'

/**
 * The deck (M4 S8, milestone D17): one pending proposal across all ideas, the next ones peeking
 * behind it, a pager (`2 / 5`). A proposal that arrives while one is being read never replaces it:
 * it adds a dot and an "N new" badge. While the deck has focus: Enter or ⌘1 accepts, E edits,
 * X rejects, A puts it aside (M4 S9), J/K and the arrow keys page. Owners and admins decide; members only read.
 */
const props = defineProps<{ entries: DeckCard[], canDecide: boolean }>()
const emit = defineEmits<{ openIdea: [id: string] }>()

const state = ref(emptyDeck())
function dispatch(action: DeckAction) {
  state.value = deckReducer(state.value, action)
}
watch(() => props.entries.map(e => e.proposal.id), ids => dispatch({ type: 'sync', ids }), { immediate: true })

const pager = computed(() => pagerOf(state.value))
const current = computed(() => props.entries.find(e => e.proposal.id === state.value.currentId) ?? null)
const behind = computed(() => Math.min(2, Math.max(0, pager.value.total - pager.value.position)))

// The keys act only while focus is inside the deck, and never while a dialog or the help sheet is open.
const root = useTemplateRef<HTMLElement>('root')
const focused = ref(false)
const helpOpen = useShortcutHelpOpen()
const card = useTemplateRef<{ accept: () => void, edit: () => void, reject: () => void, aside: () => void }>('card')
const onControl = () => !!document.activeElement?.closest('button, a, [role="button"], [role^="menuitem"], [role="option"]')
const active = computed(() => focused.value && !helpOpen.value)

function onFocusOut(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !root.value?.contains(event.relatedTarget)) focused.value = false
}

// The card that was decided leaves the deck with the focus on its button: keep it on the deck.
function decided() {
  void nextTick(() => root.value?.focus())
}

registerShortcutHints('ideas:deck', () => ({
  id: 'ideas:deck',
  label: 'Proposals',
  order: 3,
  hints: [
    ...props.canDecide
      ? [
          { label: 'Accept the proposal', keys: ['enter', 'meta_1'] },
          { label: 'Edit, then accept', keys: ['e'] },
          { label: 'Reject the proposal', keys: ['x'] },
          { label: 'Put the proposal aside', keys: ['a'] }
        ]
      : [],
    { label: 'Next proposal', keys: ['j', 'arrowright'] },
    { label: 'Previous proposal', keys: ['k', 'arrowleft'] }
  ]
}))

defineShortcuts(computed(() => !active.value
  ? {}
  : {
      j: () => dispatch({ type: 'next' }),
      arrowright: () => dispatch({ type: 'next' }),
      k: () => dispatch({ type: 'prev' }),
      arrowleft: () => dispatch({ type: 'prev' }),
      ...props.canDecide && {
        // Enter keeps its meaning on a focused button or link.
        enter: () => { if (!onControl() && !typingTarget(document.activeElement)) card.value?.accept() },
        meta_1: () => card.value?.accept(),
        e: () => card.value?.edit(),
        x: () => card.value?.reject(),
        a: () => card.value?.aside()
      }
    }))
</script>

<template>
  <section
    ref="root"
    tabindex="0"
    aria-label="Proposals to decide"
    class="space-y-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-primary"
    @focusin="focused = true"
    @focusout="onFocusOut"
  >
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-small font-medium text-highlighted">
        Proposals to decide
      </h2>
      <div class="flex items-center gap-1">
        <button
          v-if="pager.newCount > 0"
          type="button"
          class="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-mini text-highlighted transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-elevated"
          @click="dispatch({ type: 'showNew' })"
        >
          <span
            class="size-1.5 rounded-full bg-primary"
            aria-hidden="true"
          />
          {{ pager.newCount }} new
        </button>
        <UButton
          icon="i-lucide-chevron-left"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Previous proposal"
          :disabled="!pager.hasPrev"
          @click="dispatch({ type: 'prev' })"
        />
        <span
          class="min-w-12 text-center font-mono text-mini text-muted"
          aria-live="polite"
        >{{ pager.label }}</span>
        <UButton
          icon="i-lucide-chevron-right"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Next proposal"
          :disabled="!pager.hasNext"
          @click="dispatch({ type: 'next' })"
        />
      </div>
    </div>

    <div
      v-if="current"
      class="relative isolate"
      :style="{ paddingBottom: `${behind * 8}px` }"
    >
      <!-- The next proposals peek out below the one being read. -->
      <div
        v-for="n in behind"
        :key="n"
        class="absolute inset-x-0 top-0 rounded-lg border border-default bg-elevated"
        :style="{ bottom: `${(behind - n) * 8}px`, marginInline: `${n * 8}px`, zIndex: -n }"
        aria-hidden="true"
      />
      <IdeaProposalCard
        :key="current.proposal.id"
        ref="card"
        class="relative"
        :idea="current.idea"
        :proposal="current.proposal"
        :research-doc="current.researchDoc"
        :can-decide="canDecide"
        show-idea
        @decided="decided"
        @open-idea="id => emit('openIdea', id)"
      />
    </div>

    <p class="text-mini text-muted">
      <template v-if="canDecide">
        <UKbd value="enter" /> accept · <UKbd value="E" /> edit · <UKbd value="X" /> reject · <UKbd value="A" /> put aside ·
      </template>
      <UKbd value="J" /> / <UKbd value="K" /> or the arrow keys to page
    </p>
  </section>
</template>
