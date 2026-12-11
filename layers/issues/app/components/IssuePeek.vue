<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'

// Space: a floating summary of the focused issue, without leaving the list.
const props = defineProps<{ issue: Issue }>()

const { update } = useIssueContext()

function set(kind: IssuePropertyKind, value: string | number | null) {
  update([props.issue], propertyPatch(kind, value))
}
</script>

<template>
  <aside
    class="pointer-events-auto absolute end-4 top-14 z-10 flex max-h-[70%] w-[420px] flex-col overflow-hidden rounded-xl border border-default bg-elevated shadow-2xl"
    aria-label="Issue preview"
  >
    <header class="flex items-center gap-2 px-4 pt-3 text-mini text-muted">
      <span>{{ issue.identifier }}</span>
      <span class="ms-auto flex items-center gap-1">
        <UKbd value="space" /> to close
      </span>
    </header>
    <h2 class="px-4 pt-2 text-regular font-semibold text-highlighted">
      {{ issue.title }}
    </h2>
    <div class="flex flex-wrap gap-1.5 px-4 pt-3">
      <IssuePropertyChip
        kind="state"
        :value="issue.stateId"
        with-label
        @select="set('state', $event)"
      />
      <IssuePropertyChip
        kind="priority"
        :value="issue.priority"
        with-label
        @select="set('priority', $event)"
      />
      <IssuePropertyChip
        kind="assignee"
        :value="issue.assigneeId"
        with-label
        @select="set('assignee', $event)"
      />
      <IssuePropertyChip
        kind="project"
        :value="issue.projectId"
        with-label
        @select="set('project', $event)"
      />
    </div>
    <p
      class="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap px-4 py-4 text-small"
      :class="issue.description ? 'text-default' : 'text-dimmed'"
    >
      {{ issue.description || 'No description.' }}
    </p>
  </aside>
</template>
