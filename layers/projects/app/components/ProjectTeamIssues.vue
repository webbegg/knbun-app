<script setup lang="ts">
import { compareIssues } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'

// One team's part of a project's issues, as list rows whose properties can be changed in
// place (with undo). Each team gets its own issue context: states and members are per team.
const props = defineProps<{ team: TeamWithStates, issues: readonly Issue[] }>()
const emit = defineEmits<{ open: [issue: Issue] }>()

provideIssueContext(computed(() => props.team))

const position = computed(() => new Map(props.team.states.map(s => [s.id, s.position])))
/** Workflow order, then the usual priority order. */
const sorted = computed(() => [...props.issues].sort((a, b) =>
  (position.value.get(a.stateId) ?? 0) - (position.value.get(b.stateId) ?? 0) || compareIssues(a, b)))

const PROPERTIES = ['priority', 'identifier', 'state', 'labels', 'assignee'] as const
</script>

<template>
  <section :aria-label="`${team.name} issues`">
    <h3 class="flex h-9 items-center gap-2 border-b border-default bg-elevated/40 px-6 text-small font-medium text-highlighted">
      {{ team.name }}
      <span class="text-muted">{{ issues.length }}</span>
    </h3>
    <IssueRow
      v-for="issue in sorted"
      :key="issue.id"
      :issue="issue"
      :focused="false"
      :selected="false"
      :properties="PROPERTIES"
      class="px-6"
      @open="emit('open', issue)"
    />
  </section>
</template>
