<script setup lang="ts">
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import type { ProjectStatus } from '#layers/workspace/shared/domain'

// A project's status as a small icon, like Linear's: a dashed ring for backlog, an empty
// ring when planned, a half-filled one in progress, pause bars, a check or a cross.
const props = defineProps<{ status: ProjectStatus }>()
// design: fallback is the canceled colour of PROJECT_STATUSES (shared data, D10)
const color = computed(() => PROJECT_STATUSES.find(s => s.value === props.status)?.color ?? '#95a2b3')
</script>

<template>
  <svg
    viewBox="0 0 14 14"
    class="size-3.5 shrink-0"
    :style="{ color }"
    aria-hidden="true"
  >
    <circle
      v-if="status === 'backlog'"
      cx="7"
      cy="7"
      r="5.5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-dasharray="2 1.6"
    />
    <template v-else-if="status === 'planned' || status === 'started'">
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <path
        v-if="status === 'started'"
        d="M7 3.5 A3.5 3.5 0 0 1 7 10.5 Z"
        fill="currentColor"
      />
    </template>
    <template v-else-if="status === 'paused'">
      <circle
        cx="7"
        cy="7"
        r="6.25"
        fill="currentColor"
      />
      <path
        d="M5.4 4.6v4.8M8.6 4.6v4.8"
        stroke="var(--ui-bg)"
        stroke-width="1.4"
        stroke-linecap="round"
      />
    </template>
    <template v-else>
      <circle
        cx="7"
        cy="7"
        r="6.25"
        fill="currentColor"
      />
      <path
        :d="status === 'completed' ? 'M4.4 7.2 6.2 9 9.6 5.2' : 'M5 5l4 4M9 5l-4 4'"
        fill="none"
        stroke="var(--ui-bg)"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
  </svg>
</template>
