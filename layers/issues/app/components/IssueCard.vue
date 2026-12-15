<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { DisplayProperty } from '../utils/view'
import { issueBadges } from '#layers/workspace/app/utils/issue-extensions'

// A board card: ID and assignee on top, the title, labels, then property chips.
// Dragging is handled by the board; the card only marks itself draggable.
const props = defineProps<{
  issue: Issue
  focused: boolean
  selected: boolean
  dragging: boolean
  properties: readonly DisplayProperty[]
}>()
const emit = defineEmits<{
  focus: []
  toggleSelect: []
  open: []
}>()

const { update } = useIssueContext()
const isDraft = computed(() => props.issue.number === 0)
const show = (property: DisplayProperty) => props.properties.includes(property)
// Badges other layers add (e.g. readiness' "Needs info").
const badges = issueBadges()
const createdLabel = computed(() => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(props.issue.createdAt))

function set(kind: IssuePropertyKind, value: string | number | null) {
  update([props.issue], propertyPatch(kind, value))
}
</script>

<template>
  <div
    role="gridcell"
    :aria-selected="selected"
    :aria-label="`${issue.identifier} ${issue.title}`"
    :data-issue-id="issue.id"
    :data-focused="focused || undefined"
    :draggable="!isDraft"
    class="group flex cursor-default flex-col gap-2 rounded-lg bg-elevated px-3 py-2.5 text-small shadow-[inset_0_0_0_1px_var(--ui-border)] transition duration-(--kn-dur-quick) ease-snappy"
    :class="[
      selected ? 'bg-primary/10 shadow-[inset_0_0_0_1px_var(--ui-primary)]' : focused ? 'bg-accented/60 shadow-[inset_0_0_0_1px_var(--ui-text-dimmed)]' : '',
      dragging && 'opacity-40',
      isDraft && 'opacity-60'
    ]"
    @mouseenter="emit('focus')"
    @click.exact="emit('open')"
    @click.meta.exact="emit('toggleSelect')"
    @click.ctrl.exact="emit('toggleSelect')"
  >
    <div class="flex h-5 items-center gap-2">
      <span
        v-if="show('identifier')"
        class="text-mini text-muted tabular-nums"
      >{{ isDraft ? '…' : issue.identifier }}</span>
      <template v-if="!isDraft">
        <component
          :is="badge.component"
          v-for="badge in badges"
          :key="badge.id"
          :issue-id="issue.id"
          :identifier="issue.identifier"
        />
      </template>
      <span class="flex-1" />
      <IssuePropertyChip
        v-if="show('assignee')"
        kind="assignee"
        :value="issue.assigneeId"
        @select="set('assignee', $event)"
      />
    </div>

    <div class="flex items-start gap-1">
      <span
        v-if="show('state')"
        class="-ms-1 -mt-0.5 shrink-0"
      >
        <IssuePropertyChip
          kind="state"
          :value="issue.stateId"
          @select="set('state', $event)"
        />
      </span>
      <p class="line-clamp-2 min-w-0 font-medium text-highlighted">
        {{ issue.title }}
      </p>
    </div>

    <IssueLabels
      v-if="show('labels') && issue.labelIds.length > 0"
      :label-ids="issue.labelIds"
      :issue="isDraft ? undefined : issue"
    />

    <div
      v-if="show('priority') || show('created') || (show('project') && issue.projectId)"
      class="flex min-w-0 items-center gap-1.5"
    >
      <IssuePropertyChip
        v-if="show('priority')"
        kind="priority"
        :value="issue.priority"
        with-label
        @select="set('priority', $event)"
      />
      <IssuePropertyChip
        v-if="show('project') && issue.projectId"
        kind="project"
        :value="issue.projectId"
        with-label
        class="min-w-0"
        @select="set('project', $event)"
      />
      <span
        v-if="show('created')"
        class="ms-auto text-mini text-dimmed"
      >{{ createdLabel }}</span>
    </div>
  </div>
</template>
