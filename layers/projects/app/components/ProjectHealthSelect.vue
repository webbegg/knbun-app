<script setup lang="ts">
import { PROJECT_HEALTHS } from '#layers/projects/shared/projects'
import type { ProjectHealth } from '#layers/projects/shared/projects'

// Three toggle buttons: on track, at risk, off track.
const model = defineModel<ProjectHealth>({ required: true })
</script>

<template>
  <div
    role="radiogroup"
    aria-label="Health"
    class="flex items-center gap-1"
  >
    <UButton
      v-for="health in PROJECT_HEALTHS"
      :key="health.value"
      role="radio"
      :aria-checked="model === health.value"
      :icon="health.icon"
      :label="health.label"
      size="xs"
      color="neutral"
      :variant="model === health.value ? 'soft' : 'ghost'"
      :ui="{ leadingIcon: 'size-3.5' }"
      :style="model === health.value ? { color: health.color } : undefined"
      @click="model = health.value"
    />
  </div>
</template>
