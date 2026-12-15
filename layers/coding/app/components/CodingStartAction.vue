<script setup lang="ts">
import { PROMPT_MAX } from '#layers/agents/shared/sessions'
import { codingStart } from '#layers/coding/app/utils/coding-display'

/**
 * "Start coding" in an issue's header (M6 S6, D3): for owners and admins on an issue whose
 * project has a repository. It asks first when the issue isn't Ready, then opens the session
 * in the Workbench. Also a palette command while the issue is open.
 */
const props = defineProps<{ identifier: string }>()

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { data: issue } = useIssueQuery(slug, () => props.identifier)
const { data: readiness } = useIssueReadinessQuery(slug, () => props.identifier)
const { start } = useCodingActions(slug)

const state = computed(() => codingStart({
  role: shell.value?.role,
  projectId: issue.value?.projectId ?? null,
  verdict: readiness.value?.verdict ?? null,
  projects: shell.value?.projects ?? []
}))
const open = ref(false)
const prompt = ref('')
/** Set when the server says the issue isn't Ready although this tab thought it was. */
const refusedNotReady = ref(false)
const confirm = computed(() => state.value.confirm || refusedNotReady.value)
watch(open, (value) => {
  if (value) refusedNotReady.value = false
})

async function startCoding() {
  try {
    const { session } = await start.mutateAsync({ identifier: props.identifier, prompt: prompt.value.trim() || undefined, confirmNotReady: confirm.value })
    open.value = false
    prompt.value = ''
    await navigateTo(`/${slug.value}/workbench?session=${session.id}`)
  } catch (cause) {
    const { message, reason } = failureOf(cause)
    if (reason === 'NotReady') {
      refusedNotReady.value = true
      return
    }
    toast.add({ title: 'Could not start coding', description: message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

registerCommands('coding:issue', () => ({
  id: 'coding-issue',
  label: 'Issue',
  order: 16,
  items: state.value.visible ? [{ id: 'start-coding', label: `Start coding on ${props.identifier}`, icon: 'i-lucide-code', onSelect: () => (open.value = true) }] : []
}))
</script>

<template>
  <template v-if="state.visible">
    <UButton
      icon="i-lucide-code"
      label="Start coding"
      color="neutral"
      variant="ghost"
      size="sm"
      @click="open = true"
    />
    <UModal
      v-model:open="open"
      :title="`Start coding on ${identifier}`"
      description="knbun's agent works on the issue in its own copy of the repository, in a sandbox. You review its changes here before knbun opens a draft PR."
    >
      <template #body>
        <form
          class="space-y-4"
          @submit.prevent="startCoding"
        >
          <UAlert
            v-if="confirm"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="`${identifier} isn't Ready`"
            :description="readiness?.verdict === 'needsInfo'
              ? 'Its readiness check says it needs more information, so the agent may guess at what is missing.'
              : 'Its readiness was never checked, so the agent may find it unclear.'"
          />
          <UFormField
            label="Instructions"
            hint="Optional"
          >
            <UTextarea
              v-model="prompt"
              :maxlength="PROMPT_MAX"
              :rows="3"
              autoresize
              placeholder="Anything the issue doesn't say: where to start, what to leave alone…"
              aria-label="Instructions"
              class="w-full"
            />
          </UFormField>
          <div class="flex justify-end gap-2">
            <UButton
              label="Cancel"
              color="neutral"
              variant="subtle"
              @click="open = false"
            />
            <UButton
              type="submit"
              icon="i-lucide-code"
              :label="confirm ? 'Start anyway' : 'Start coding'"
              :color="confirm ? 'warning' : 'primary'"
              :loading="start.isLoading.value"
            />
          </div>
        </form>
      </template>
    </UModal>
  </template>
</template>
