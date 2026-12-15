<script setup lang="ts">
import { suggestionLine } from '#layers/readiness/app/utils/readiness-display'
import type { TriageSuggestionView } from '#layers/readiness/shared/api'

/**
 * A new issue's triage suggestions (M5 S6): one chip each, with the model's reason, to accept
 * (written as you, with your rights to edit the issue) or dismiss for good. Nothing shows when
 * there is none. Live `issue` changes refresh it.
 */
const props = defineProps<{ identifier: string, issueId: string }>()

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { data: suggestions } = useSuggestionsQuery(slug, () => props.identifier)
const { accept, dismiss } = useSuggestionActions(slug, () => props.identifier)
const working = ref<string | null>(null)

function fail(title: string, cause: unknown) {
  const failure = cause as { data?: { statusMessage?: string }, statusMessage?: string }
  toast.add({ title, description: failure.data?.statusMessage ?? failure.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function decide(suggestion: TriageSuggestionView, action: 'accept' | 'dismiss') {
  if (working.value !== null) return
  working.value = suggestion.id
  try {
    await (action === 'accept' ? accept : dismiss).mutateAsync(suggestion.id)
  } catch (cause) {
    fail(action === 'accept' ? 'Could not apply the suggestion' : 'Could not dismiss the suggestion', cause)
  } finally {
    working.value = null
  }
}
</script>

<template>
  <section
    v-if="suggestions?.length"
    class="space-y-2"
    aria-labelledby="triage-title"
  >
    <h2
      id="triage-title"
      class="text-small font-medium text-highlighted"
    >
      Suggestions
    </h2>
    <ul class="space-y-1.5">
      <li
        v-for="suggestion in suggestions"
        :key="suggestion.id"
        class="flex items-start gap-2 rounded-md border border-default px-3 py-2"
      >
        <UIcon
          name="i-lucide-sparkles"
          class="mt-0.5 size-4 shrink-0 text-muted"
        />
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="truncate text-small font-medium text-highlighted">
            {{ suggestionLine(suggestion) }}
          </p>
          <p class="text-mini text-muted">
            {{ suggestion.reason }}
          </p>
        </div>
        <UButton
          label="Accept"
          icon="i-lucide-check"
          size="xs"
          color="neutral"
          variant="outline"
          :loading="working === suggestion.id && accept.isLoading.value"
          :disabled="working !== null && working !== suggestion.id"
          @click="decide(suggestion, 'accept')"
        />
        <UButton
          label="Dismiss"
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          :loading="working === suggestion.id && dismiss.isLoading.value"
          :disabled="working !== null && working !== suggestion.id"
          @click="decide(suggestion, 'dismiss')"
        />
      </li>
    </ul>
  </section>
</template>
