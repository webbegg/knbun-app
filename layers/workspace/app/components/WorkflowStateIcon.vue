<script setup lang="ts">
import type { WorkflowStateType } from '#layers/workspace/shared/domain'

// Status glyphs encode the workflow category at a glance:
// dashed ring = backlog, ring = unstarted, half disc = started, check = completed, cross = canceled.
defineProps<{
  type: WorkflowStateType
  color: string
}>()
</script>

<template>
  <svg
    viewBox="0 0 14 14"
    class="size-3.5 shrink-0"
    :style="{ color }"
    aria-hidden="true"
  >
    <circle
      v-if="type === 'backlog'"
      cx="7"
      cy="7"
      r="6"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-dasharray="2 1.6"
    />
    <circle
      v-else-if="type === 'unstarted'"
      cx="7"
      cy="7"
      r="6"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
    />
    <template v-else-if="type === 'started'">
      <circle
        cx="7"
        cy="7"
        r="6"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <path
        d="M7 3.5a3.5 3.5 0 0 1 0 7z"
        fill="currentColor"
      />
    </template>
    <template v-else>
      <circle
        cx="7"
        cy="7"
        r="7"
        fill="currentColor"
      />
      <path
        v-if="type === 'completed'"
        d="M4.2 7.2l1.9 1.9 3.7-3.9"
        fill="none"
        stroke="var(--ui-bg)"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        v-else
        d="M5 5l4 4M9 5l-4 4"
        stroke="var(--ui-bg)"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </template>
  </svg>
</template>
