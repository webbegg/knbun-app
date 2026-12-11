<script setup lang="ts">
import type { IssueOptionKind } from '../utils/properties'

const props = defineProps<{
  kind: IssueOptionKind
  value: string | number | null
}>()

const { team, memberById, labelById, projectById } = useIssueContext()
const state = computed(() => props.kind === 'state' ? team.value.states.find(s => s.id === props.value) : undefined)
const label = computed(() => props.kind === 'label' && typeof props.value === 'string' ? labelById.value.get(props.value) : undefined)
const project = computed(() => props.kind === 'project' && typeof props.value === 'string' ? projectById.value.get(props.value) : undefined)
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
  <span
    v-else-if="kind === 'project'"
    class="flex size-4 items-center justify-center"
  >
    <ProjectStatusIcon
      v-if="project"
      :status="project.status"
    />
    <UIcon
      v-else
      name="i-lucide-box"
      class="size-3.5 text-dimmed"
    />
  </span>
  <span
    v-else-if="kind === 'label'"
    class="flex size-4 items-center justify-center"
  >
    <IssueLabelDot
      v-if="label"
      :color="label.color"
    />
    <UIcon
      v-else
      name="i-lucide-tag"
      class="size-3.5 text-dimmed"
    />
  </span>
</template>
