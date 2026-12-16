<script setup lang="ts">
import { FOREIGN_MESSAGE, LOGIN_MESSAGE } from '#layers/ideas/app/utils/capture-queue'
import type { QueuedNote } from '#layers/ideas/app/utils/capture-queue'

/**
 * The notes kept on this device (M4 S7): how many wait to send, why the oldest has not gone out,
 * "Send now", and each note with its refusal, to edit or delete. Notes saved by another account
 * are only counted and can be deleted: they are private, so they are never shown or sent. Signed
 * out, the notes may be the person's own: they are hidden and kept until they log in again.
 */
const props = withDefaults(defineProps<{ canEdit?: boolean }>(), { canEdit: true })
const emit = defineEmits<{ edit: [item: QueuedNote] }>()
const { slug } = useCurrentWorkspace()
const queue = useIdeaQueue(slug)

const excerpt = (note: string) => note.split('\n').find(line => line.trim() !== '')?.trim() ?? note
const own = computed(() => queue.access.value === 'own')
/** Why the last delete was refused (the note was being sent, backlog C4). */
const refusal = ref<string | null>(null)
function remove(clientKey: string) {
  const result = queue.remove(clientKey)
  refusal.value = result.ok ? null : result.message
}
// Once the note has gone out (or stayed), the refusal no longer applies.
watch(() => queue.items.value, () => {
  refusal.value = null
})
</script>

<template>
  <section
    v-if="queue.items.value.length"
    aria-label="Notes kept on this device"
    class="space-y-2 rounded-md border border-default p-3"
  >
    <p
      v-if="queue.access.value === 'locked'"
      class="text-small text-warning"
      role="status"
    >
      {{ LOGIN_MESSAGE }}
    </p>
    <div
      v-else-if="queue.access.value === 'otherAccount'"
      class="flex flex-wrap items-center justify-between gap-2"
    >
      <p
        class="text-small text-warning"
        role="alert"
      >
        {{ FOREIGN_MESSAGE }}
      </p>
      <UButton
        label="Delete saved notes"
        icon="i-lucide-trash-2"
        size="xs"
        color="neutral"
        variant="subtle"
        @click="queue.clear()"
      />
    </div>
    <div
      v-else
      class="flex items-center justify-between gap-2"
    >
      <p
        class="text-small font-medium text-highlighted"
        role="status"
      >
        {{ queue.label.value ?? 'Nothing waiting to send' }}
      </p>
      <UButton
        v-if="queue.label.value"
        label="Send now"
        icon="i-lucide-send"
        size="xs"
        color="neutral"
        variant="subtle"
        :loading="queue.draining.value"
        @click="queue.send()"
      />
    </div>
    <p
      v-if="queue.problem.value && own"
      class="text-small text-warning"
      role="alert"
    >
      {{ queue.problem.value }}
    </p>
    <p
      v-if="refusal"
      class="text-small text-warning"
      role="alert"
    >
      {{ refusal }}
    </p>
    <p
      v-if="queue.unsaved.value"
      class="text-small text-error"
      role="alert"
    >
      This device could not save your notes. Keep this tab open until they are sent.
    </p>
    <ul class="divide-y divide-default">
      <li
        v-for="item in queue.items.value"
        :key="item.clientKey"
        class="flex items-start gap-2 py-2"
      >
        <div class="min-w-0 flex-1">
          <p class="truncate text-small text-highlighted">
            {{ own ? excerpt(item.note) : 'A saved note' }}
          </p>
          <p
            v-if="queue.access.value === 'otherAccount'"
            class="text-mini text-muted"
          >
            Not sent from this account
          </p>
          <p
            v-else-if="queue.access.value === 'locked'"
            class="text-mini text-muted"
          >
            Kept until you log in
          </p>
          <p
            v-else-if="item.status === 'refused'"
            class="text-mini text-error"
          >
            Not accepted: {{ item.message }}
          </p>
          <p
            v-else
            class="text-mini text-muted"
          >
            Waiting to send
          </p>
        </div>
        <UButton
          v-if="props.canEdit && own"
          icon="i-lucide-pencil"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Edit this note"
          @click="emit('edit', item)"
        />
        <UButton
          v-if="queue.access.value !== 'locked'"
          icon="i-lucide-trash-2"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Delete this note"
          @click="remove(item.clientKey)"
        />
      </li>
    </ul>
  </section>
</template>
