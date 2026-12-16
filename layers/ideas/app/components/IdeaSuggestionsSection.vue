<script setup lang="ts">
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { suggestionActions, suggestionLine } from '#layers/ideas/app/utils/idea-suggestions'
import type { IdeaSuggestion } from '#layers/ideas/shared/domain'

/**
 * The project page's "Related archived ideas" section (M4 S11): archived ideas knbun thinks bear
 * on this project. *Reopen* (owners and admins) evaluates the idea again with this project among
 * the candidates; *Dismiss* (owners and admins too) hides the suggestion for good. The list refetches on every live
 * `ideas` change, because its query sits under the ideas key. Nothing shows when there is none.
 */
const props = defineProps<{ projectId: string }>()

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { data: suggestions } = useIdeaSuggestionsQuery(slug, () => props.projectId)
const { reopen, dismiss } = useIdeaSuggestionActions(slug, () => props.projectId)
const project = computed(() => shell.value?.projects.find(p => p.id === props.projectId))
const actions = computed(() => suggestionActions(shell.value?.role))
const working = ref<string | null>(null)

function fail(title: string, cause: unknown) {
  toast.add({ title, description: ideaFailure(cause).description, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function reopenIdea(suggestion: IdeaSuggestion) {
  if (working.value !== null) return
  working.value = suggestion.ideaId
  try {
    await reopen.mutateAsync(suggestion.ideaId)
    toast.add({ title: `Reopened for ${project.value?.name ?? 'this project'}`, description: 'knbun is evaluating it again.', icon: 'i-lucide-sparkles' })
  } catch (cause) {
    fail('Could not reopen the idea', cause)
  } finally {
    working.value = null
  }
}

async function dismissIdea(suggestion: IdeaSuggestion) {
  if (working.value !== null) return
  working.value = suggestion.ideaId
  try {
    await dismiss.mutateAsync(suggestion.ideaId)
  } catch (cause) {
    fail('Could not dismiss the suggestion', cause)
  } finally {
    working.value = null
  }
}
</script>

<template>
  <section
    v-if="suggestions?.length"
    aria-labelledby="related-ideas"
  >
    <h2
      id="related-ideas"
      class="pb-2 text-small font-medium text-highlighted"
    >
      Related archived ideas
    </h2>
    <ul class="divide-y divide-default rounded-lg border border-default">
      <li
        v-for="suggestion in suggestions"
        :key="suggestion.ideaId"
        class="flex items-center gap-3 px-3 py-2"
      >
        <NuxtLink
          :to="`/${slug}/ideas?idea=${suggestion.ideaId}`"
          class="min-w-0 flex-1"
        >
          <span class="block truncate text-small text-highlighted hover:underline">{{ suggestion.title }}</span>
          <span
            v-if="suggestionLine(suggestion)"
            class="block truncate text-mini text-muted"
          >{{ suggestionLine(suggestion) }}</span>
        </NuxtLink>
        <UButton
          v-if="actions.reopen"
          label="Reopen"
          icon="i-lucide-refresh-cw"
          color="neutral"
          variant="subtle"
          size="xs"
          :loading="working === suggestion.ideaId && reopen.isLoading.value"
          :disabled="working !== null"
          @click="reopenIdea(suggestion)"
        />
        <UButton
          v-if="actions.dismiss"
          label="Dismiss"
          color="neutral"
          variant="ghost"
          size="xs"
          :loading="working === suggestion.ideaId && dismiss.isLoading.value"
          :disabled="working !== null"
          @click="dismissIdea(suggestion)"
        />
      </li>
    </ul>
  </section>
</template>
