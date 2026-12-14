<script setup lang="ts">
import type { Agent, AgentToken } from '#layers/agents/shared/agents'

defineOptions({ name: 'AgentsSettingsPage' })

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { query, create, createToken, revokeToken, remove } = useAgents(slug)
const { data: agents, error, isPending } = query

const forbidden = computed(() => (error.value as { statusCode?: number } | null)?.statusCode === 403)

const newAgentOpen = ref(false)
const newAgentName = ref('')
/** The secret just created: shown once, then gone. */
const revealed = ref<{ agentName: string, token: string } | null>(null)
const removing = ref<Agent | null>(null)

const mcpUrl = `${window.location.origin}/mcp`
const connectCommand = (token: string) =>
  `claude mcp add --transport http knbun ${mcpUrl} --header "Authorization: Bearer ${token}"`

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const formatDate = (ms: number) => dateFormat.format(ms)

function fail(title: string, cause: unknown) {
  const message = cause as { data?: { statusMessage?: string }, statusMessage?: string }
  toast.add({ title, description: message.data?.statusMessage ?? message.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function submitNewAgent() {
  const name = newAgentName.value.trim()
  if (!name) {
    return
  }
  try {
    const { agent, token } = await create.mutateAsync({ name })
    newAgentOpen.value = false
    newAgentName.value = ''
    revealed.value = { agentName: agent.name, token }
  } catch (cause) {
    fail('Could not create the agent', cause)
  }
}

async function addToken(agent: Agent) {
  try {
    const { token } = await createToken.mutateAsync({ agentId: agent.id, name: `Token ${agent.tokens.length + 1}` })
    revealed.value = { agentName: agent.name, token }
  } catch (cause) {
    fail('Could not create the token', cause)
  }
}

async function revoke(agent: Agent, token: AgentToken) {
  try {
    await revokeToken.mutateAsync({ agentId: agent.id, tokenId: token.id })
    toast.add({ title: `Revoked ${token.name}`, description: 'Anything using it stops working now.', icon: 'i-lucide-key-round' })
  } catch (cause) {
    fail('Could not revoke the token', cause)
  }
}

async function confirmRemove() {
  const agent = removing.value
  if (!agent) {
    return
  }
  try {
    await remove.mutateAsync(agent.id)
    removing.value = null
  } catch (cause) {
    fail('Could not remove the agent', cause)
  }
}

async function copy(text: string) {
  await navigator.clipboard.writeText(text)
  toast.add({ title: 'Copied', icon: 'i-lucide-copy-check' })
}
</script>

<template>
  <UDashboardPanel id="agents">
    <template #header>
      <UDashboardNavbar title="Agents">
        <template #right>
          <UButton
            v-if="!forbidden"
            icon="i-lucide-plus"
            label="New agent"
            size="sm"
            @click="newAgentOpen = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-2xl space-y-6 py-8">
        <div class="space-y-1">
          <p class="text-muted">
            Agents are workspace members that work through API tokens instead of a password. They see every team, can be assigned issues, and their changes show up in the activity like anyone else's.
          </p>
        </div>

        <p
          v-if="forbidden"
          class="rounded-md border border-default p-4 text-muted"
        >
          Only workspace owners and admins can manage agents.
        </p>

        <div
          v-else-if="isPending"
          class="space-y-2"
        >
          <USkeleton
            v-for="i in 2"
            :key="i"
            class="h-24 w-full"
          />
        </div>

        <div
          v-else-if="agents && agents.length === 0"
          class="rounded-md border border-dashed border-default p-8 text-center text-muted"
        >
          No agents yet. Create one to give an AI assistant its own token.
        </div>

        <ul
          v-else
          class="space-y-3"
        >
          <li
            v-for="agent in agents"
            :key="agent.id"
            class="rounded-md border border-default"
          >
            <div class="flex items-center gap-3 px-4 py-3">
              <UAvatar
                icon="i-lucide-bot"
                :alt="agent.name"
                size="sm"
              />
              <div class="min-w-0 flex-1">
                <p class="truncate font-medium text-highlighted">
                  {{ agent.name }}
                </p>
                <p class="text-mini text-dimmed">
                  Added {{ formatDate(agent.createdAt) }}
                </p>
              </div>
              <UButton
                icon="i-lucide-key-round"
                label="New token"
                color="neutral"
                variant="subtle"
                size="sm"
                :loading="createToken.isLoading.value"
                @click="addToken(agent)"
              />
              <UButton
                icon="i-lucide-trash-2"
                color="neutral"
                variant="ghost"
                size="sm"
                :aria-label="`Remove ${agent.name}`"
                @click="removing = agent"
              />
            </div>

            <ul class="border-t border-default">
              <li
                v-if="agent.tokens.length === 0"
                class="px-4 py-2 text-muted"
              >
                No active tokens: this agent can't connect.
              </li>
              <li
                v-for="token in agent.tokens"
                :key="token.id"
                class="flex items-center gap-3 px-4 py-2"
              >
                <UIcon
                  name="i-lucide-key-round"
                  class="text-dimmed"
                />
                <span class="text-highlighted">{{ token.name }}</span>
                <code class="text-mini text-dimmed">{{ token.prefix }}…</code>
                <span class="flex-1 text-right text-mini text-dimmed">
                  {{ token.lastUsedAt ? `Last used ${formatDate(token.lastUsedAt)}` : 'Never used' }}
                </span>
                <UButton
                  label="Revoke"
                  color="error"
                  variant="ghost"
                  size="xs"
                  @click="revoke(agent, token)"
                />
              </li>
            </ul>
          </li>
        </ul>

        <AgentBuiltInSettings
          v-if="!forbidden && !isPending"
          :agents="agents ?? []"
          :can-edit="shell?.role === 'owner'"
        />
      </div>

      <UModal
        v-model:open="newAgentOpen"
        title="New agent"
        description="It joins every team in this workspace and gets a first API token."
      >
        <template #body>
          <form
            class="space-y-4"
            @submit.prevent="submitNewAgent"
          >
            <UFormField label="Name">
              <UInput
                v-model="newAgentName"
                placeholder="Claude"
                maxlength="48"
                autofocus
                class="w-full"
              />
            </UFormField>
            <div class="flex justify-end">
              <UButton
                type="submit"
                label="Create agent"
                :disabled="!newAgentName.trim()"
                :loading="create.isLoading.value"
              />
            </div>
          </form>
        </template>
      </UModal>

      <UModal
        :open="revealed !== null"
        :title="`Token for ${revealed?.agentName}`"
        description="Copy it now. It is shown only once; if you lose it, revoke it and create another."
        :dismissible="false"
        @update:open="value => { if (!value) revealed = null }"
      >
        <template #body>
          <div
            v-if="revealed"
            class="space-y-4"
          >
            <div class="flex gap-2">
              <UInput
                :model-value="revealed.token"
                readonly
                class="flex-1 font-mono"
                @focus="($event.target as HTMLInputElement).select()"
              />
              <UButton
                icon="i-lucide-copy"
                label="Copy"
                @click="copy(revealed.token)"
              />
            </div>
            <div class="space-y-2 text-muted">
              <p>
                Connect any MCP client to <code class="text-highlighted">{{ mcpUrl }}</code> with the header <code class="text-highlighted">Authorization: Bearer &lt;token&gt;</code>. For Claude Code:
              </p>
              <div class="flex gap-2">
                <code class="flex-1 truncate rounded-md bg-elevated px-2 py-1.5 text-mini">{{ connectCommand(revealed.token) }}</code>
                <UButton
                  icon="i-lucide-copy"
                  color="neutral"
                  variant="subtle"
                  aria-label="Copy command"
                  @click="copy(connectCommand(revealed.token))"
                />
              </div>
            </div>
            <div class="flex justify-end">
              <UButton
                label="Done"
                color="neutral"
                variant="subtle"
                @click="revealed = null"
              />
            </div>
          </div>
        </template>
      </UModal>

      <UModal
        :open="removing !== null"
        :title="`Remove ${removing?.name}?`"
        description="Its tokens stop working and it leaves every team. Its past activity stays."
        @update:open="value => { if (!value) removing = null }"
      >
        <template #body>
          <div class="flex justify-end gap-2">
            <UButton
              label="Cancel"
              color="neutral"
              variant="ghost"
              @click="removing = null"
            />
            <UButton
              label="Remove agent"
              color="error"
              :loading="remove.isLoading.value"
              @click="confirmRemove"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
