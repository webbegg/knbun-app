<script setup lang="ts">
import { AGENT_CAPS, AGENT_MODELS } from '#layers/agents/shared/agent-settings'
import type { AgentAuth, AgentModel, AgentTestResult } from '#layers/agents/shared/agent-settings'

/**
 * Settings › Agents › Built-in agent (M3 S7): how knbun runs Claude itself. Owners and admins
 * see it; only owners change it or run Test. The API key is write-only.
 */
const props = defineProps<{
  /** The workspace's agent members, to pick the one knbun acts as. */
  agents: { id: string, name: string }[]
  canEdit: boolean
}>()

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { query, save, removeKey, test } = useAgentSettings(slug)
const settings = computed(() => query.data.value)

const MODEL_LABELS: Record<AgentModel, string> = { sonnet: 'Sonnet', opus: 'Opus', haiku: 'Haiku' }
const modelItems = AGENT_MODELS.map(value => ({ value, label: MODEL_LABELS[value] }))

const form = reactive({
  auth: 'subscription' as AgentAuth,
  model: 'sonnet' as AgentModel,
  agentId: undefined as string | undefined,
  maxTurns: AGENT_CAPS.maxTurns.default as number,
  maxBudgetUsd: AGENT_CAPS.maxBudgetUsd.default as number,
  timeoutMinutes: AGENT_CAPS.timeoutMinutes.default as number,
  dailyBudgetUsd: AGENT_CAPS.dailyBudgetUsd.default as number,
  maxConcurrent: AGENT_CAPS.maxConcurrent.default as number,
  apiKey: ''
})
// The form follows the saved settings while untouched; a refetch (on window focus, say)
// never overwrites edits, and a save brings it back in line.
const snapshot = () => JSON.stringify(form)
let synced = snapshot()
const sync = (saved: NonNullable<typeof settings.value>) => {
  Object.assign(form, {
    auth: saved.auth,
    model: saved.model,
    agentId: saved.agentId ?? undefined,
    maxTurns: saved.maxTurns,
    maxBudgetUsd: saved.maxBudgetUsd,
    timeoutMinutes: saved.timeoutMinutes,
    dailyBudgetUsd: saved.dailyBudgetUsd,
    maxConcurrent: saved.maxConcurrent,
    apiKey: ''
  })
  synced = snapshot()
}
watch(settings, (saved) => {
  if (saved && snapshot() === synced) sync(saved)
}, { immediate: true })

const authItems = computed(() => [
  { value: 'subscription', label: 'This computer\'s Claude account', description: 'Runs with the Claude account logged in on the machine knbun runs on.' },
  {
    value: 'apiKey',
    label: 'API key',
    description: settings.value?.secretConfigured === false
      ? 'Set NUXT_AGENT_SECRET (at least 32 characters) on the server to store a key.'
      : 'An Anthropic API key, stored encrypted. It is never shown again.',
    disabled: settings.value?.secretConfigured === false
  }
])
const agentItems = computed(() => props.agents.map(a => ({ value: a.id, label: a.name })))
const missingKey = computed(() => form.auth === 'apiKey' && !settings.value?.hasApiKey && form.apiKey.trim() === '')
const testResult = ref<AgentTestResult | null>(null)

function errorMessage(cause: unknown) {
  const failure = cause as { data?: { statusMessage?: string, data?: { issues?: { message: string }[] } }, statusMessage?: string }
  return failure.data?.data?.issues?.[0]?.message ?? failure.data?.statusMessage ?? failure.statusMessage
}

async function submit() {
  try {
    await save.mutateAsync({
      auth: form.auth,
      model: form.model,
      agentId: form.agentId ?? null,
      maxTurns: form.maxTurns,
      maxBudgetUsd: form.maxBudgetUsd,
      timeoutMinutes: form.timeoutMinutes,
      dailyBudgetUsd: form.dailyBudgetUsd,
      maxConcurrent: form.maxConcurrent,
      ...form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}
    }).then(sync)
    toast.add({ title: 'Built-in agent saved', icon: 'i-lucide-check' })
  } catch (cause) {
    toast.add({ title: 'Could not save', description: errorMessage(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

async function forgetKey() {
  try {
    await removeKey.mutateAsync()
    toast.add({ title: 'API key removed', description: 'knbun uses this computer\'s Claude account again.', icon: 'i-lucide-key-round' })
  } catch (cause) {
    toast.add({ title: 'Could not remove the key', description: errorMessage(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

async function runTest() {
  testResult.value = null
  try {
    testResult.value = await test.mutateAsync()
  } catch (cause) {
    testResult.value = { ok: false, apiKeySource: null, costUsd: 0, error: errorMessage(cause) ?? 'The test could not run' }
  }
}

const caps = [
  { key: 'maxTurns', label: 'Turns per run', step: 1 },
  { key: 'maxBudgetUsd', label: 'Budget per run ($)', step: 0.05 },
  { key: 'timeoutMinutes', label: 'Minutes per run', step: 1 },
  { key: 'dailyBudgetUsd', label: 'Daily budget ($)', step: 0.5 },
  { key: 'maxConcurrent', label: 'Runs at once', step: 1 }
] as const
</script>

<template>
  <section
    aria-labelledby="built-in-agent"
    class="space-y-4 rounded-md border border-default p-4"
  >
    <div class="space-y-1">
      <h2
        id="built-in-agent"
        class="font-medium text-highlighted"
      >
        Built-in agent
      </h2>
      <p class="text-small text-muted">
        knbun can run Claude itself for chats and research, acting as one of your agent members. Each run is capped, and the daily budget counts every run in this workspace.
      </p>
    </div>

    <div
      v-if="query.isPending.value"
      class="space-y-2"
    >
      <USkeleton class="h-8 w-full" />
      <USkeleton class="h-24 w-full" />
    </div>

    <form
      v-else-if="settings"
      class="space-y-4"
      @submit.prevent="submit"
    >
      <fieldset
        :disabled="!canEdit"
        class="space-y-4"
      >
        <UFormField label="Log in with">
          <URadioGroup
            v-model="form.auth"
            :items="authItems"
          />
        </UFormField>

        <UFormField
          v-if="form.auth === 'apiKey'"
          label="API key"
          :description="settings.hasApiKey ? 'Enter a new key to replace the saved one.' : undefined"
        >
          <div class="flex items-center gap-2">
            <span
              v-if="settings.hasApiKey"
              class="font-mono text-small text-muted"
            >•••• {{ settings.apiKeyHint }}</span>
            <UInput
              v-model="form.apiKey"
              type="password"
              autocomplete="off"
              :placeholder="settings.hasApiKey ? 'Replace the key' : 'sk-ant-…'"
              class="flex-1"
              aria-label="API key"
            />
            <UButton
              v-if="settings.hasApiKey && canEdit"
              label="Remove"
              color="neutral"
              variant="subtle"
              :loading="removeKey.isLoading.value"
              @click="forgetKey"
            />
          </div>
        </UFormField>

        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Model">
            <USelect
              v-model="form.model"
              :items="modelItems"
              class="w-full"
              aria-label="Model"
            />
          </UFormField>
          <UFormField
            label="Acts as"
            :description="agents.length === 0 ? 'Create an agent member above first.' : undefined"
          >
            <USelect
              v-model="form.agentId"
              :items="agentItems"
              placeholder="Choose an agent"
              class="w-full"
              aria-label="Acts as"
            />
          </UFormField>
        </div>

        <div class="grid gap-4 sm:grid-cols-3">
          <UFormField
            v-for="cap in caps"
            :key="cap.key"
            :label="cap.label"
            :hint="`${AGENT_CAPS[cap.key].min}–${AGENT_CAPS[cap.key].max}`"
          >
            <UInputNumber
              v-model="form[cap.key]"
              :min="AGENT_CAPS[cap.key].min"
              :max="AGENT_CAPS[cap.key].max"
              :step="cap.step"
              class="w-full"
              :aria-label="cap.label"
            />
          </UFormField>
        </div>
      </fieldset>

      <div
        v-if="testResult"
        role="status"
      >
        <UAlert
          :color="testResult.ok ? 'success' : 'error'"
          variant="subtle"
          :icon="testResult.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-alert'"
          :title="testResult.ok ? 'knbun reached Claude' : 'The test failed'"
          :description="testResult.ok
            ? `Logged in with ${testResult.apiKeySource === 'none' ? 'this computer\'s Claude account' : testResult.apiKeySource}. Cost ${formatCost(testResult.costUsd)}.`
            : testResult.error ?? undefined"
        />
      </div>

      <div
        v-if="canEdit"
        class="flex items-center justify-end gap-2"
      >
        <UButton
          label="Test"
          icon="i-lucide-plug-zap"
          color="neutral"
          variant="subtle"
          :loading="test.isLoading.value"
          @click="runTest"
        />
        <UButton
          type="submit"
          label="Save"
          :disabled="missingKey"
          :loading="save.isLoading.value"
        />
      </div>
      <p
        v-else
        class="text-small text-muted"
      >
        Only workspace owners can change the built-in agent.
      </p>
    </form>
  </section>
</template>
