<script setup lang="ts">
import type { IssuePropertyKind } from '../utils/properties'

const props = defineProps<{
  kind: IssuePropertyKind
  value: string | number | null
}>()

const { team, memberById } = useIssueContext()
const state = computed(() => props.kind === 'state' ? team.value.states.find(s => s.id === props.value) : undefined)
</script>

<template>
  <WorkflowStateIcon
    v-if="kind === 'state' && state"
    :type="state.type"
    :color="state.color"
  />
  <IssuePriorityIcon
    v-else-if="kind === 'priority'"
    :priority="Number(value)"
  />
  <IssueAssigneeAvatar
    v-else-if="kind === 'assignee'"
    :member="typeof value === 'string' ? memberById.get(value) : null"
  />
</template>
