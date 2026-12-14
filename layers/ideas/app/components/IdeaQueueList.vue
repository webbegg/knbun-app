<script setup lang="ts">
import type { QueuedNote } from '#layers/ideas/app/utils/capture-queue'

/**
 * The notes kept on this device (M4 S7): how many wait to send, why the oldest has not gone out,
 * "Send now", and each note with its refusal, to edit or delete.
 */
const props = withDefaults(defineProps<{ canEdit?: boolean }>(), { canEdit: true })
const emit = defineEmits<{ edit: [item: QueuedNote] }>()
const { slug } = useCurrentWorkspace()
const queue = useIdeaQueue(slug)

const excerpt = (note: string) => note.split('\n').find(line => line.trim() !== '')?.trim() ?? note
</script>

<template>
  <section
    v-if="queue.items.value.length"
    aria-label="Notes kept on this device"
    class="space-y-2 rounded-md border border-default p-3"
  >
    <div class="flex items-center justify-between gap-2">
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
      v-if="queue.problem.value"
      class="text-small text-warning"
      role="alert"
    >
      {{ queue.problem.value }}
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
            {{ excerpt(item.note) }}
          </p>
          <p
            v-if="item.status === 'refused'"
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
          v-if="props.canEdit"
          icon="i-lucide-pencil"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Edit this note"
          @click="emit('edit', item)"
        />
        <UButton
          icon="i-lucide-trash-2"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Delete this note"
          @click="queue.remove(item.clientKey)"
        />
      </li>
    </ul>
  </section>
</template>
