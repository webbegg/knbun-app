<script setup lang="ts">
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import type { DeckCard } from '#layers/ideas/app/utils/idea-display'
import { PROPOSAL_KIND_DISPLAY } from '#layers/ideas/app/utils/idea-display'

/**
 * The Aside tray (M4 S9): the proposals put aside, out of the deck. "Bring back" returns one to
 * the deck; the server drops its draft then, so it is handed to the card here first. Owners and
 * admins bring proposals back; members see the tray.
 */
defineProps<{ entries: DeckCard[], canDecide: boolean }>()
const emit = defineEmits<{ openIdea: [id: string] }>()

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { unaside } = useIdeaActions(slug)
const drafts = useRestoredDrafts()
const bringing = ref<string | null>(null)

async function bringBack(entry: DeckCard) {
  if (bringing.value !== null) return
  bringing.value = entry.proposal.id
  const draft = entry.proposal.asideDraft
  try {
    // Before the call: the card that comes back finds the draft waiting.
    if (draft) drafts.put(entry.proposal.id, draft)
    await unaside.mutateAsync({ ideaId: entry.idea.id, proposalId: entry.proposal.id })
    toast.add({ title: 'Back on the deck', icon: 'i-lucide-undo-2' })
  } catch (cause) {
    drafts.take(entry.proposal.id)
    const failure = ideaFailure(cause)
    toast.add({ title: 'Could not bring it back', description: failure.description, color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    bringing.value = null
  }
}
</script>

<template>
  <section
    v-if="entries.length"
    aria-labelledby="aside-tray"
    class="space-y-2"
  >
    <h2
      id="aside-tray"
      class="flex items-center gap-2 text-small font-medium text-highlighted"
    >
      <UIcon
        name="i-lucide-inbox"
        class="size-4 text-muted"
      />
      Aside
      <span class="font-mono text-muted">{{ entries.length }}</span>
    </h2>
    <ul class="divide-y divide-default rounded-lg border border-default">
      <li
        v-for="entry in entries"
        :key="entry.proposal.id"
        class="flex items-center gap-3 px-3 py-2"
      >
        <button
          type="button"
          class="min-w-0 flex-1 text-start"
          @click="emit('openIdea', entry.idea.id)"
        >
          <span class="block truncate text-small text-highlighted">{{ entry.proposal.why }}</span>
          <span class="block truncate text-mini text-muted">
            {{ entry.idea.title }} · {{ PROPOSAL_KIND_DISPLAY[entry.proposal.kind].label }}<template v-if="entry.proposal.asideDraft"> · has a draft</template>
          </span>
        </button>
        <UButton
          v-if="canDecide"
          label="Bring back"
          icon="i-lucide-undo-2"
          color="neutral"
          variant="subtle"
          size="xs"
          :loading="bringing === entry.proposal.id"
          :disabled="bringing !== null"
          @click="bringBack(entry)"
        />
      </li>
    </ul>
  </section>
</template>
