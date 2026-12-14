<script setup lang="ts">
import { isFinalSessionState, PROMPT_MAX } from '#layers/agents/shared/sessions'
import type { SessionDetail } from '#layers/agents/shared/sessions'

/**
 * A session knbun runs (M3 S8): the conversation (people's messages, knbun's answers in
 * Markdown, its steps folded), the running indicator with Stop, cost and turns, a chat's
 * composer and End chat.
 */
const props = defineProps<{
  session: SessionDetail
  /** Owners and admins: they message, stop and end it. */
  canManage: boolean
}>()

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { message, stop, complete } = useSessionActions(slug)

const items = computed(() => conversationItems(props.session.activities))
const composer = computed(() => composerState(props.session, props.canManage))
const draft = ref('')
const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const canEnd = computed(() => props.canManage && props.session.kind === 'chat' && !props.session.running && !isFinalSessionState(props.session.state))

// The latest entry is in view on opening, and new ones scroll in, as in any chat.
const end = useTemplateRef<HTMLElement>('end')
watch(() => props.session.activities.length, async (_, previous) => {
  await nextTick()
  end.value?.scrollIntoView({ block: 'end', behavior: previous === undefined ? 'auto' : 'smooth' })
}, { immediate: true })

function fail(title: string, cause: unknown) {
  const failure = cause as { data?: { statusMessage?: string }, statusMessage?: string }
  toast.add({ title, description: failure.data?.statusMessage ?? failure.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function send() {
  const body = draft.value.trim()
  if (!body || composer.value.disabled) return
  try {
    await message.mutateAsync({ sessionId: props.session.id, body })
    draft.value = ''
  } catch (cause) {
    fail('Could not send', cause)
  }
}

function onKeydown(event: KeyboardEvent) {
  if (composerKey(event) === 'send') {
    event.preventDefault()
    void send()
  }
}

async function stopRun() {
  try {
    await stop.mutateAsync(props.session.id)
  } catch (cause) {
    fail('Could not stop the run', cause)
  }
}

async function endChat() {
  try {
    await complete.mutateAsync(props.session.id)
    toast.add({ title: 'Chat ended', icon: 'i-lucide-circle-check' })
  } catch (cause) {
    fail('Could not end the chat', cause)
  }
}
</script>

<template>
  <section
    aria-label="Conversation"
    class="space-y-4"
  >
    <div class="flex flex-wrap items-center gap-3 text-small text-muted">
      <span
        v-if="session.running"
        class="flex items-center gap-1.5 text-highlighted"
        role="status"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-4 animate-spin text-primary"
        />
        knbun is working…
      </span>
      <span>{{ formatCost(session.costUsd) }} · {{ session.turns }} turn{{ session.turns === 1 ? '' : 's' }}</span>
      <span class="flex-1" />
      <UButton
        v-if="session.running && canManage"
        icon="i-lucide-square"
        label="Stop"
        color="neutral"
        variant="subtle"
        size="xs"
        :loading="stop.isLoading.value"
        @click="stopRun"
      />
      <UButton
        v-if="canEnd"
        icon="i-lucide-circle-check"
        label="End chat"
        color="neutral"
        variant="subtle"
        size="xs"
        :loading="complete.isLoading.value"
        @click="endChat"
      />
    </div>

    <ol class="space-y-4">
      <li
        v-for="item in items"
        :key="item.key"
      >
        <div
          v-if="item.type === 'prompt'"
          class="ml-8 rounded-lg bg-elevated px-3 py-2"
        >
          <p class="pb-1 text-mini text-dimmed">
            {{ item.activity.author?.name ?? 'Former member' }} · {{ time.format(item.activity.createdAt) }}
          </p>
          <p class="whitespace-pre-wrap break-words">
            {{ item.activity.body }}
          </p>
        </div>

        <details
          v-else-if="item.type === 'steps'"
          class="text-small text-muted"
        >
          <summary class="cursor-pointer select-none hover:text-highlighted">
            {{ item.activities.length }} step{{ item.activities.length === 1 ? '' : 's' }}
          </summary>
          <ul class="mt-1 space-y-0.5 border-l border-default pl-3">
            <li
              v-for="step in item.activities"
              :key="step.id"
              class="truncate"
              :title="step.body"
            >
              {{ step.body }}
            </li>
          </ul>
        </details>

        <UAlert
          v-else-if="item.type === 'question'"
          color="warning"
          variant="subtle"
          icon="i-lucide-message-circle-question"
          title="knbun asks"
          :description="item.activity.body"
        />

        <p
          v-else-if="item.type === 'error'"
          class="flex items-start gap-2 text-small text-error"
        >
          <UIcon
            name="i-lucide-triangle-alert"
            class="mt-0.5 size-4 shrink-0"
          />
          <span class="whitespace-pre-wrap break-words">{{ item.activity.body }}</span>
        </p>

        <div
          v-else
          class="min-w-0"
        >
          <p class="pb-1 text-mini text-dimmed">
            {{ session.agent.name }} · {{ time.format(item.activity.createdAt) }}
          </p>
          <IssueMarkdownEditor
            :model-value="item.activity.body"
            :editable="false"
          />
        </div>
      </li>
    </ol>
    <div ref="end" />

    <form
      v-if="composer.visible"
      class="space-y-1"
      @submit.prevent="send"
    >
      <UTextarea
        v-model="draft"
        :maxlength="PROMPT_MAX"
        :rows="2"
        autoresize
        :disabled="composer.disabled"
        placeholder="Message knbun…"
        aria-label="Message knbun"
        class="w-full"
        @keydown="onKeydown"
      />
      <div class="flex items-center justify-between gap-2">
        <span class="text-mini text-dimmed">{{ composer.hint ?? 'Enter to send · Shift+Enter for a new line' }}</span>
        <UButton
          type="submit"
          icon="i-lucide-send"
          label="Send"
          size="sm"
          :disabled="composer.disabled || !draft.trim()"
          :loading="message.isLoading.value"
        />
      </div>
    </form>
  </section>
</template>
