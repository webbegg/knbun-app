<script setup lang="ts">
import { AGENT_REFUSALS } from '#layers/agents/shared/agent-settings'
import { PROMPT_MAX } from '#layers/agents/shared/sessions'

/**
 * Starts a session knbun runs itself (M3 S8): a chat or a research question about the
 * target, or about a project picked here. Emits the new session once its first run started.
 */
const props = defineProps<{
  /** What it is about; without one, a project is picked here (the Workbench's "+ New chat"). */
  target?: { issue: string } | { project: string }
  /** Research is offered only with a target. */
  allowResearch?: boolean
}>()
const emit = defineEmits<{ started: [sessionId: string] }>()

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { start } = useSessionActions(slug)

const kind = ref<'chat' | 'research'>('chat')
const prompt = ref('')
const projectId = ref<string | undefined>()
const projects = computed(() => (shell.value?.projects ?? []).map(p => ({ value: p.id, label: p.name })))
const kindItems = [
  { value: 'chat', label: 'Chat', description: 'Ask about the code and the work; follow up as often as you like.' },
  { value: 'research', label: 'Research', description: 'knbun looks into a question and writes a cited research document.' }
]
const chosenTarget = computed(() => props.target ?? (projectId.value ? { project: projectId.value } : undefined))
const ready = computed(() => chosenTarget.value !== undefined && prompt.value.trim() !== '')

async function submit() {
  const target = chosenTarget.value
  if (!target || !ready.value) return
  try {
    const { session } = await start.mutateAsync({ target, tool: 'knbun', kind: kind.value, prompt: prompt.value.trim() })
    prompt.value = ''
    emit('started', session.id)
  } catch (cause) {
    const failure = cause as { data?: { statusMessage?: string, data?: { reason?: string } }, statusMessage?: string }
    const reason = failure.data?.data?.reason
    toast.add({
      title: reason === AGENT_REFUSALS.notConfigured || reason === AGENT_REFUSALS.secretMissing ? 'Set up the built-in agent first' : 'Could not start the session',
      description: failure.data?.statusMessage ?? failure.statusMessage,
      color: 'error',
      icon: 'i-lucide-circle-alert',
      ...reason === AGENT_REFUSALS.notConfigured || reason === AGENT_REFUSALS.secretMissing
        ? { actions: [{ label: 'Open settings', to: `/${slug.value}/settings/agents` }] }
        : {}
    })
  }
}

function onKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault()
    void submit()
  }
}
</script>

<template>
  <form
    class="space-y-4"
    @submit.prevent="submit"
  >
    <UFormField
      v-if="!target"
      label="Project"
      :description="projects.length === 0 ? 'Create a project first: knbun chats about a project and its repository.' : undefined"
    >
      <USelect
        v-model="projectId"
        :items="projects"
        placeholder="Choose a project"
        class="w-full"
        aria-label="Project"
      />
    </UFormField>
    <UFormField
      v-if="allowResearch"
      label="Kind"
    >
      <URadioGroup
        v-model="kind"
        :items="kindItems"
        orientation="horizontal"
      />
    </UFormField>
    <UFormField :label="kind === 'research' ? 'Question' : 'Message'">
      <UTextarea
        v-model="prompt"
        :maxlength="PROMPT_MAX"
        :rows="4"
        autoresize
        autofocus
        class="w-full"
        :placeholder="kind === 'research' ? 'What should knbun find out?' : 'Ask knbun about this…'"
        :aria-label="kind === 'research' ? 'Question' : 'Message'"
        @keydown="onKeydown"
      />
    </UFormField>
    <div class="flex items-center justify-between gap-2">
      <span class="text-mini text-dimmed">Runs on this server as the built-in agent · ⌘/Ctrl Enter to start</span>
      <UButton
        type="submit"
        :label="kind === 'research' ? 'Start research' : 'Start chat'"
        icon="i-lucide-sparkles"
        :disabled="!ready"
        :loading="start.isLoading.value"
      />
    </div>
  </form>
</template>
