<script setup lang="ts">
import { PROJECT_HEALTHS } from '#layers/projects/shared/projects'
import type { ProjectHealth } from '#layers/projects/shared/projects'

// How a project is going: a colored icon and its label, or a quiet "No updates".
// The tooltip also shows on keyboard focus; inside a link (list rows) pass `:focusable="false"`.
defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ health: ProjectHealth | null, iconOnly?: boolean, focusable?: boolean }>(), { focusable: true })
const meta = computed(() => PROJECT_HEALTHS.find(h => h.value === props.health))
</script>

<template>
  <UTooltip :text="meta ? `Health: ${meta.label}` : 'No updates yet'">
    <span
      v-bind="$attrs"
      :tabindex="focusable ? 0 : undefined"
      class="inline-flex items-center gap-1.5 rounded-sm text-mini focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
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
  </UTooltip>
</template>
