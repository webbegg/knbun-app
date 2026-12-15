<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { DisplayProperty } from '../utils/view'
import { issueBadges } from '#layers/workspace/app/utils/issue-extensions'

// One dense list row: priority · ID · status · title ……… labels · project · assignee · date.
// `properties` picks which of those show (display options).
const props = defineProps<{
  issue: Issue
  focused: boolean
  selected: boolean
  properties: readonly DisplayProperty[]
}>()
const emit = defineEmits<{
  focus: []
  toggleSelect: []
  open: []
}>()

const { update } = useIssueContext()
const isDraft = computed(() => props.issue.number === 0)

const createdLabel = computed(() => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(props.issue.createdAt))

const show = (property: DisplayProperty) => props.properties.includes(property)
// Badges other layers add (e.g. readiness' "Needs info").
const badges = issueBadges()

function set(kind: IssuePropertyKind, value: string | number | null) {
  update([props.issue], propertyPatch(kind, value))
}
</script>

<template>
  <div
    role="row"
    :aria-selected="selected"
    :data-focused="focused || undefined"
    :data-issue-id="issue.id"
    class="group relative flex h-11 cursor-default items-center gap-2 border-b border-muted pe-4 ps-3 text-small transition-colors duration-(--kn-dur-quick) ease-snappy"
    :class="[
      selected ? 'bg-primary/10' : focused ? 'bg-elevated' : 'hover:bg-elevated/60',
      isDraft && 'opacity-60'
    ]"
    @mouseenter="emit('focus')"
    @click="emit('open')"
  >
    <span
      v-if="focused"
      class="absolute inset-y-0 start-0 w-0.5 bg-primary"
      aria-hidden="true"
    />

    <UCheckbox
      :model-value="selected"
      size="sm"
      :aria-label="`Select ${issue.identifier}`"
      class="transition-opacity duration-(--kn-dur-quick) ease-snappy"
      :class="selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
      @click.stop
      @update:model-value="emit('toggleSelect')"
    />

    <IssuePropertyChip
      v-if="show('priority')"
      kind="priority"
      :value="issue.priority"
      @select="set('priority', $event)"
    />

    <span
      v-if="show('identifier')"
      class="w-14 shrink-0 tracking-[-0.02em] text-muted tabular-nums"
    >
      {{ isDraft ? '…' : issue.identifier }}
    </span>

    <IssuePropertyChip
      v-if="show('state')"
      kind="state"
      :value="issue.stateId"
      @select="set('state', $event)"
    />

    <span class="min-w-0 flex-1 truncate font-medium text-highlighted">{{ issue.title }}</span>

    <template v-if="!isDraft">
      <component
        :is="badge.component"
        v-for="badge in badges"
        :key="badge.id"
        :issue-id="issue.id"
        :identifier="issue.identifier"
        class="shrink-0"
      />
    </template>

    <IssueLabels
      v-if="show('labels') && issue.labelIds.length > 0"
      :label-ids="issue.labelIds"
      :issue="isDraft ? undefined : issue"
      class="hidden max-w-[40%] shrink-0 flex-nowrap overflow-hidden sm:flex"
    />

    <IssuePropertyChip
      v-if="show('project') && issue.projectId"
      kind="project"
      :value="issue.projectId"
      with-label
      class="hidden max-w-40 shrink-0 sm:inline-flex"
      @select="set('project', $event)"
    />

    <IssuePropertyChip
      v-if="show('assignee')"
      kind="assignee"
      :value="issue.assigneeId"
      @select="set('assignee', $event)"
    />

    <span
      v-if="show('created')"
      class="w-12 shrink-0 text-end text-mini text-dimmed"
    >{{ createdLabel }}</span>
  </div>
</template>
