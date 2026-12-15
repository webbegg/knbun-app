<script setup lang="ts">
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { authorLabel, revisionOf, versionSummary } from '#layers/ideas/app/utils/proposal-thread'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { AXES, MESSAGE_MAX } from '#layers/ideas/shared/ideas'

/**
 * A proposal's thread (M4 S9, D18): "Revised after your reply" with the previous version, the
 * person's and the agent's messages, a running line while a reply run revises it, and the
 * "Anything to add?" field (Enter sends). A reply revises or settles this proposal; it never
 * creates new ones. The text lives with the card (`v-model:reply`), so putting the card aside can carry it.
 */
const props = defineProps<{
  ideaId: string
  proposal: IdeaProposal
  /** Owners and admins may reply to a pending proposal in the deck while no reply run is going. */
  canReply: boolean
  /** A reply run is revising this proposal now. */
  running: boolean
}>()
const reply = defineModel<string>('reply', { default: '' })

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { reply: send } = useIdeaActions(slug)

const revision = computed(() => revisionOf(props.proposal))
const previousSummary = computed(() => revision.value ? versionSummary(props.proposal.kind, revision.value.previous.payload) : [])

async function submit() {
  const body = reply.value.trim()
  if (body === '' || !props.canReply || send.isLoading.value) return
  try {
    await send.mutateAsync({ ideaId: props.ideaId, proposalId: props.proposal.id, body })
    reply.value = ''
    toast.add({ title: 'Reply sent', description: 'knbun is revising the proposal.', icon: 'i-lucide-send' })
  } catch (cause) {
    const failure = ideaFailure(cause)
    toast.add({ title: failure.title, description: failure.description, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
</script>

<template>
  <section
    v-if="revision || proposal.messages.length || running || canReply"
    aria-label="Reply thread"
    class="space-y-3 border-t border-default pt-3"
  >
    <div
      v-if="revision"
      class="space-y-1"
    >
      <p class="flex items-center gap-1.5 text-small font-medium text-highlighted">
        <UIcon
          name="i-lucide-pencil-line"
          class="size-4 text-muted"
        />
        {{ revision.label }}
      </p>
      <details class="rounded-md border border-default p-2">
        <summary class="cursor-pointer text-mini font-medium text-muted">
          Previous version
        </summary>
        <div class="space-y-2 pt-2 text-small text-toned">
          <p class="font-medium text-highlighted">
            {{ revision.previous.why }}
          </p>
          <ul class="list-disc space-y-0.5 ps-5">
            <li
              v-for="(change, index) in revision.previous.changes"
              :key="index"
            >
              {{ change }}
            </li>
          </ul>
          <p class="text-mini text-muted">
            <span
              v-for="axis in AXES"
              :key="axis"
              class="me-3 capitalize"
            >{{ axis }}: {{ revision.previous.axes[axis].level }}</span>
          </p>
          <ul
            v-if="previousSummary.length"
            class="space-y-0.5 text-mini text-muted"
          >
            <li
              v-for="(line, index) in previousSummary"
              :key="index"
            >
              {{ line }}
            </li>
          </ul>
        </div>
      </details>
    </div>

    <ol
      v-if="proposal.messages.length"
      class="space-y-2"
      aria-label="Messages"
    >
      <li
        v-for="message in proposal.messages"
        :key="message.id"
        class="rounded-md px-3 py-2 text-small"
        :class="message.authorKind === 'agent' ? 'bg-elevated' : 'border border-default'"
      >
        <p class="flex items-center justify-between gap-2 text-mini text-muted">
          <span class="font-medium text-toned">{{ authorLabel(message) }}</span>
          <time :datetime="new Date(message.createdAt).toISOString()">{{ time.format(message.createdAt) }}</time>
        </p>
        <p class="whitespace-pre-wrap text-highlighted">
          {{ message.body }}
        </p>
      </li>
    </ol>

    <p
      v-if="running"
      class="flex items-center gap-1.5 text-small text-muted"
      role="status"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-4 animate-spin"
      />
      knbun is working on your reply…
    </p>

    <form
      v-if="canReply"
      @submit.prevent="submit"
    >
      <UInput
        v-model="reply"
        :maxlength="MESSAGE_MAX"
        class="w-full"
        placeholder="Anything to add?"
        aria-label="Anything to add?"
        :loading="send.isLoading.value"
        :disabled="send.isLoading.value"
      />
    </form>
  </section>
</template>
