<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { DisplayProperty, IssueGroup } from '../utils/view'

// The board layout: one column per group, cards dragged between columns.
// Dragging a selected card moves the whole selection. State lives in IssueTeamView.
const props = defineProps<{
  label: string
  groups: IssueGroup[]
  focusedId: string | null
  selected: ReadonlySet<string>
  properties: readonly DisplayProperty[]
  /** False when the view isn't grouped by a property, so a drop would change nothing. */
  droppable: boolean
}>()
const emit = defineEmits<{
  focus: [id: string]
  toggle: [id: string]
  open: [issue: Issue]
  create: [group: IssueGroup]
  /** `from` is the column the drag started in. */
  move: [ids: string[], group: IssueGroup, from: IssueGroup]
}>()

const dragged = ref<string[]>([])
const draggedFrom = ref<IssueGroup | null>(null)
const overKey = ref<string | null>(null)
const draggedSet = computed(() => new Set(dragged.value))

function onDragStart(event: DragEvent, issue: Issue, group: IssueGroup) {
  if (!props.droppable || issue.number === 0) {
    event.preventDefault()
    return
  }
  draggedFrom.value = group
  const all = props.groups.flatMap(g => g.issues.map(i => i.id))
  dragged.value = props.selected.has(issue.id) ? all.filter(id => props.selected.has(id)) : [issue.id]
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', issue.identifier)
  }
}

function onDragOver(event: DragEvent, group: IssueGroup) {
  if (dragged.value.length === 0 || group.stale) {
    return
  }
  event.preventDefault()
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move'
  }
  overKey.value = group.key
}

function onDragLeave(event: DragEvent) {
  const column = event.currentTarget as HTMLElement
  if (!column.contains(event.relatedTarget as Node | null)) {
    overKey.value = null
  }
}

function onDrop(group: IssueGroup) {
  if (dragged.value.length > 0 && draggedFrom.value) {
    emit('move', dragged.value, group, draggedFrom.value)
  }
  reset()
}

function reset() {
  dragged.value = []
  draggedFrom.value = null
  overKey.value = null
}
</script>

<template>
  <div
    role="grid"
    :aria-label="label"
    class="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3"
  >
    <section
      v-for="group in groups"
      :key="group.key"
      role="row"
      :aria-label="group.label"
      class="flex max-h-full w-80 shrink-0 flex-col rounded-lg transition-colors duration-(--kn-dur-quick) ease-snappy"
      :class="overKey === group.key ? 'bg-primary/10 ring-1 ring-primary/40' : 'bg-muted/40'"
      @dragover="onDragOver($event, group)"
      @dragleave="onDragLeave"
      @drop.prevent="onDrop(group)"
    >
      <header class="flex h-10 shrink-0 items-center gap-2 ps-3 pe-1.5">
        <IssuePropertyIcon
          v-if="group.kind"
          :kind="group.kind"
          :value="group.value"
        />
        <span class="truncate font-medium text-highlighted">{{ group.label }}</span>
        <span class="text-dimmed tabular-nums">{{ group.issues.length }}</span>
        <UButton
          v-if="!group.stale"
          icon="i-lucide-plus"
          color="neutral"
          variant="ghost"
          size="xs"
          class="ms-auto"
          :aria-label="`Create issue in ${group.label}`"
          @click="emit('create', group)"
        />
      </header>
      <div class="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-1.5">
        <IssueCard
          v-for="issue in group.issues"
          :key="issue.id"
          :issue="issue"
          :focused="issue.id === focusedId"
          :selected="selected.has(issue.id)"
          :dragging="draggedSet.has(issue.id)"
          :properties="properties"
          @dragstart="onDragStart($event, issue, group)"
          @dragend="reset"
          @focus="emit('focus', issue.id)"
          @toggle-select="emit('toggle', issue.id)"
          @open="emit('open', issue)"
        />
      </div>
    </section>
  </div>
</template>
