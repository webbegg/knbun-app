<script setup lang="ts">
import { PROJECT_HEALTHS } from '#layers/projects/shared/projects'
import type { ProjectHealth } from '#layers/projects/shared/projects'

// How a project is going: a colored icon and its label, or a quiet "No updates".
const props = defineProps<{ health: ProjectHealth | null, iconOnly?: boolean }>()
const meta = computed(() => PROJECT_HEALTHS.find(h => h.value === props.health))
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 text-mini"
    :title="meta ? `Health: ${meta.label}` : 'No updates yet'"
  >
    <UIcon
      :name="meta?.icon ?? 'i-lucide-circle-dashed'"
      class="size-3.5 shrink-0"
      :style="meta ? { color: meta.color } : undefined"
      :class="meta ? '' : 'text-dimmed'"
    />
    <span
      v-if="!iconOnly"
      :class="meta ? 'text-default' : 'text-dimmed'"
    >{{ meta?.label ?? 'No updates' }}</span>
  </span>
</template>
