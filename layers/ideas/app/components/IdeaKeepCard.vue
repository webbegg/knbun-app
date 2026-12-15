<script setup lang="ts">
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { keepButtons } from '#layers/ideas/app/utils/keep-offer'
import type { KeepOffer } from '#layers/ideas/app/utils/keep-offer'
import { KEEP_TEXT_MAX } from '#layers/ideas/shared/ideas'
import type { KEEP_SCOPES } from '#layers/ideas/shared/domain'

/**
 * "Keep this for future work?" (M4 S10, D20): asked after an edited accept or a reject with a
 * reason. The person writes the line (prefilled with their reason); it becomes guidance only on a
 * click of a keep button. "Just this time" keeps nothing.
 */
const props = defineProps<{ offer: KeepOffer }>()

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { keep } = useIdeaActions(slug)
const { remove } = useKeepOffers()

const text = ref(props.offer.text)
const projectName = computed(() => props.offer.projectId === null ? null : shell.value?.projects.find(p => p.id === props.offer.projectId)?.name ?? null)
const buttons = computed(() => keepButtons({ text: text.value, projectId: props.offer.projectId, projectName: projectName.value }))

async function save(scope: (typeof KEEP_SCOPES)[number]) {
  const line = text.value.trim()
  if (line === '' || keep.isLoading.value) return
  try {
    await keep.mutateAsync({ ideaId: props.offer.ideaId, proposalId: props.offer.proposalId, input: { scope, text: line } })
    toast.add({ title: scope === 'project' ? `Kept for ${projectName.value}` : 'Kept for the workspace', description: 'It is now in the guidance knbun reads.', icon: 'i-lucide-bookmark-check' })
    remove(props.offer.proposalId)
  } catch (cause) {
    const failure = ideaFailure(cause)
    toast.add({ title: failure.title, description: failure.description, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}
</script>

<template>
  <section
    :aria-label="`Keep this for future work? ${offer.ideaTitle}`"
    class="space-y-3 rounded-lg border border-default bg-default p-4"
  >
    <header class="space-y-0.5">
      <h3 class="text-small font-medium text-highlighted">
        Keep this for future work?
      </h3>
      <p class="truncate text-mini text-muted">
        {{ offer.ideaTitle }}
      </p>
    </header>
    <form
      class="space-y-3"
      @submit.prevent
    >
      <UInput
        v-model="text"
        :maxlength="KEEP_TEXT_MAX"
        class="w-full"
        placeholder="What should knbun do next time?"
        aria-label="What should knbun do next time?"
      />
      <div class="flex flex-wrap items-center justify-end gap-2">
        <UButton
          label="Just this time"
          color="neutral"
          variant="ghost"
          :disabled="keep.isLoading.value"
          @click="remove(offer.proposalId)"
        />
        <UButton
          v-if="buttons.project !== null"
          :label="buttons.projectLabel!"
          color="neutral"
          variant="subtle"
          :disabled="!buttons.project || keep.isLoading.value"
          @click="save('project')"
        />
        <UButton
          label="Keep for the workspace"
          :disabled="!buttons.workspace || keep.isLoading.value"
          @click="save('workspace')"
        />
      </div>
    </form>
  </section>
</template>
