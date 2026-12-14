<script setup lang="ts">
import { progressRatio } from '#layers/projects/shared/projects'
import type { ProjectProgress } from '#layers/projects/shared/projects'

// Completed share as a small ring and a percentage, like Linear's project list.
// The tooltip also shows on keyboard focus; inside a link (list rows) pass `:focusable="false"`.
defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ progress: ProjectProgress, withCounts?: boolean, focusable?: boolean }>(), { focusable: true })
const ratio = computed(() => progressRatio(props.progress))
const RADIUS = 5.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
</script>

<template>
  <UTooltip :text="`${progress.completed} of ${progress.total} issues completed`">
    <span
      v-bind="$attrs"
      :tabindex="focusable ? 0 : undefined"
      class="inline-flex items-center gap-1.5 rounded-sm text-mini text-muted tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <svg
        viewBox="0 0 14 14"
        class="size-3.5 -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="7"
          cy="7"
          :r="RADIUS"
          fill="none"
          stroke="var(--ui-border-accented)"
          stroke-width="2"
        />
        <circle
          cx="7"
          cy="7"
          :r="RADIUS"
          fill="none"
          stroke="var(--ui-primary)"
          stroke-width="2"
          :stroke-dasharray="`${ratio * CIRCUMFERENCE} ${CIRCUMFERENCE}`"
        />
      </svg>
      <span>{{ Math.round(ratio * 100) }}%</span>
      <span
        v-if="withCounts"
        class="text-dimmed"
      >{{ progress.completed }}/{{ progress.total }}</span>
    </span>
  </UTooltip>
</template>
