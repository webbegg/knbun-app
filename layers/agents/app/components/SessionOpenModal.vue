<script setup lang="ts">
import { launchCommand } from '#layers/agents/shared/launch'
import { EXTERNAL_SESSION_TOOLS } from '#layers/agents/shared/sessions'
import type { ExternalSessionTool } from '#layers/agents/shared/sessions'

/**
 * "Open session" (M2 S7): pick the agent and the tool, open the session, then copy the
 * command that starts the tool already connected and briefed. The command holds the
 * session's secret, shown only here. The third tool, "knbun (runs here)" (M3 S8), asks for
 * the first message instead and opens the session in the Workbench.
 */
const props = defineProps<{
  target: { issue: string } | { project: string }
  /** What the session is for, e.g. "ACM-12" or the project's name. */
  label: string
}>()
const open = defineModel<boolean>('open', { required: true })

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { query: agentsQuery } = useAgents(slug)
const { open: openSession } = useSessionActions(slug)

const lastAgentKey = computed(() => `knbun:last-agent:${slug.value}`)
const lastToolKey = 'knbun:last-session-tool'
const agentId = ref<string | undefined>()
type ToolChoice = ExternalSessionTool | 'knbun'
const tool = ref<ToolChoice>('claude-code')
/** The opened session's command: shown once, then gone. */
const opened = ref<{ sessionId: string, command: string } | null>(null)

const agents = computed(() => agentsQuery.data.value ?? [])

// Remembering the last choices is a convenience: blocked or full storage must never stop a session.
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Not remembered this time.
  }
}
const toolItems: { value: ToolChoice, label: string }[] = [
  ...EXTERNAL_SESSION_TOOLS.map(value => ({ value, label: TOOL_NAMES[value] })),
  { value: 'knbun', label: 'knbun (runs here)' }
]

watch(open, (isOpen) => {
  if (!isOpen) {
    opened.value = null
    return
  }
  const savedTool = stored(lastToolKey)
  tool.value = toolItems.some(t => t.value === savedTool) ? savedTool as ToolChoice : 'claude-code'
}, { immediate: true })

// The last agent used here, else the first one.
watch([agents, open], () => {
  if (!open.value || agents.value.length === 0) {
    return
  }
  const saved = stored(lastAgentKey.value)
  if (!agentId.value || !agents.value.some(a => a.id === agentId.value)) {
    agentId.value = agents.value.find(a => a.id === saved)?.id ?? agents.value[0]!.id
  }
}, { immediate: true })

/** A session knbun runs: follow it in the Workbench's drawer. */
async function started(sessionId: string) {
  store(lastToolKey, 'knbun')
  open.value = false
  await navigateTo(`/${slug.value}/workbench?session=${sessionId}`)
}

async function submit() {
  const chosenAgent = agentId.value
  const chosenTool = tool.value
  if (!chosenAgent || chosenTool === 'knbun') {
    return
  }
  try {
    const { session, token } = await openSession.mutateAsync({ target: props.target, agentId: chosenAgent, tool: chosenTool })
    // The command first: its secret exists only in this response.
    opened.value = {
      sessionId: session.id,
      command: launchCommand(chosenTool, {
        origin: window.location.origin,
        token,
        sessionId: session.id,
        target: 'issue' in props.target ? { kind: 'issue', identifier: session.issue ?? session.targetLabel } : { kind: 'project' }
      })
    }
    store(lastAgentKey.value, chosenAgent)
    store(lastToolKey, chosenTool)
  } catch (cause) {
    const failure = cause as { data?: { message?: string, statusMessage?: string }, statusMessage?: string }
    toast.add({
      title: 'Could not open the session',
      description: failure.data?.message ?? failure.data?.statusMessage ?? failure.statusMessage,
      color: 'error',
      icon: 'i-lucide-circle-alert'
    })
  }
}

async function copy() {
  if (opened.value) {
    await navigator.clipboard.writeText(opened.value.command)
    toast.add({ title: 'Copied', description: 'Run it in your terminal, in the repository.', icon: 'i-lucide-copy-check' })
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="opened ? 'Start the session' : `Open an agent session for ${label}`"
    :description="opened
      ? 'Run this in a terminal, in the repository. The agent reads its briefing first and reports here.'
      : tool === 'knbun'
        ? 'knbun runs Claude itself, on this server, as the built-in agent: it reads the code and the work, and can write documents.'
        : 'An agent member works on it in Claude Code or Codex, with its own rights and name.'"
    :dismissible="!opened"
  >
    <template #body>
      <div
        v-if="opened"
        class="space-y-4"
      >
        <pre
          class="max-h-48 overflow-auto rounded-md bg-elevated p-3 font-mono text-mini break-all whitespace-pre-wrap text-highlighted"
          aria-label="Launch command"
        >{{ opened.command }}</pre>
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-key-round"
          title="This command holds a secret"
          description="It works for 12 hours, until the session ends, and your shell history keeps it. Don't share it; revoke the session in the Workbench if it leaks."
        />
        <div class="flex items-center justify-between gap-2">
          <UButton
            :to="`/${slug}/workbench?session=${opened.sessionId}`"
            label="Follow it in the Workbench"
            color="neutral"
            variant="link"
            @click="open = false"
          />
          <div class="flex gap-2">
            <UButton
              label="Done"
              color="neutral"
              variant="subtle"
              @click="open = false"
            />
            <UButton
              icon="i-lucide-copy"
              label="Copy command"
              @click="copy"
            />
          </div>
        </div>
      </div>

      <div
        v-else-if="agentsQuery.isPending.value"
        class="space-y-2"
      >
        <USkeleton class="h-8 w-full" />
        <USkeleton class="h-8 w-full" />
      </div>

      <div
        v-else-if="agents.length === 0"
        class="space-y-3"
      >
        <p class="text-muted">
          Sessions run as an agent member, so its work is marked as an agent's. This workspace has none yet.
        </p>
        <div class="flex justify-end">
          <UButton
            :to="`/${slug}/settings/agents`"
            label="Create an agent"
            icon="i-lucide-bot"
            @click="open = false"
          />
        </div>
      </div>

      <div
        v-else
        class="space-y-4"
      >
        <UFormField label="Tool">
          <USelect
            v-model="tool"
            :items="toolItems"
            class="w-full"
            aria-label="Tool"
          />
        </UFormField>
        <ServerSessionForm
          v-if="tool === 'knbun'"
          :target="target"
          allow-research
          @started="started"
        />
        <form
          v-else
          class="space-y-4"
          @submit.prevent="submit"
        >
          <UFormField label="Agent">
            <USelect
              v-model="agentId"
              :items="agents.map(a => ({ value: a.id, label: a.name }))"
              class="w-full"
              aria-label="Agent"
            />
          </UFormField>
          <div class="flex justify-end">
            <UButton
              type="submit"
              label="Open session"
              icon="i-lucide-terminal"
              :disabled="!agentId"
              :loading="openSession.isLoading.value"
            />
          </div>
        </form>
      </div>
    </template>
  </UModal>
</template>
