<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'

// The issue's milestone, picked from its project's milestones. Only for issues in a project.
const props = defineProps<{ issue: Issue }>()

const { milestones, milestoneById, update } = useIssueContext()
const open = ref(false)

const current = computed(() => props.issue.milestoneId ? milestoneById.value.get(props.issue.milestoneId) : undefined)
const options = computed(() => milestones.value.filter(m => m.projectId === props.issue.projectId))

const formatDate = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

const items = computed(() => [
  { id: 'none', label: 'No milestone', value: null as string | null, suffix: undefined as string | undefined },
  ...options.value.map(m => ({ id: m.id, label: m.name, value: m.id as string | null, suffix: m.targetDate ? formatDate(m.targetDate) : undefined }))
].map(item => ({
  ...item,
  onSelect: () => {
    open.value = false
    if (item.value !== props.issue.milestoneId) {
      update([props.issue], { milestoneId: item.value })
    }
  }
})))
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', side: 'bottom', sideOffset: 4 }"
    :ui="{ content: 'w-64 p-0' }"
  >
    <UButton
      color="neutral"
      variant="outline"
      size="xs"
      class="rounded-full text-mini"
      :aria-label="`Set milestone: ${current?.name ?? 'No milestone'}`"
    >
      <UIcon
        name="i-lucide-milestone"
        class="size-3.5"
        :class="current ? 'text-highlighted' : 'text-dimmed'"
      />
      <span class="truncate">{{ current?.name ?? 'No milestone' }}</span>
    </UButton>

    <template #content>
      <UCommandPalette
        :groups="[{ id: 'milestone', items }]"
        placeholder="Set milestone…"
        :fuse="{ fuseOptions: { keys: ['label'] } }"
        class="h-auto max-h-80"
      >
        <template #item-leading="{ item }">
          <UIcon
            :name="item.value ? 'i-lucide-milestone' : 'i-lucide-circle-dashed'"
            class="size-4 text-muted"
          />
        </template>
        <!-- The palette shows `suffix` (the target date) after the label itself. -->
        <template #item-trailing="{ item }">
          <UIcon
            v-if="item.value === issue.milestoneId"
            name="i-lucide-check"
            class="size-4 text-muted"
          />
        </template>
        <template #empty>
          <p class="px-3 py-4 text-center text-small text-muted">
            No milestones match.
          </p>
        </template>
      </UCommandPalette>
      <p
        v-if="options.length === 0"
        class="border-t border-default px-3 py-2 text-mini text-muted"
      >
        This project has no milestones yet. Add them on the project page.
      </p>
    </template>
  </UPopover>
</template>
