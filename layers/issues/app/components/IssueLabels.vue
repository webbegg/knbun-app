<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'

// An issue's labels as pills; clicking them opens the label picker.
// With `issue`, toggles update it (with undo); without, they're emitted (e.g. a draft).
const props = defineProps<{
  labelIds: readonly string[]
  issue?: Issue
  /** Show an "Add label" button when there are none. */
  withAdd?: boolean
}>()
const emit = defineEmits<{ toggle: [labelId: string] }>()

const { update, labelById } = useIssueContext()
const open = ref(false)
closeOnEscape(open)

// A label deleted since the issue was loaded has nothing to show.
const shown = computed(() => props.labelIds.flatMap(id => labelById.value.get(id) ?? []))

function toggle(labelId: string) {
  if (!props.issue) {
    emit('toggle', labelId)
    return
  }
  const issue = props.issue
  const had = issue.labelIds.includes(labelId)
  const name = labelById.value.get(labelId)?.name ?? 'label'
  update([issue], { labelIds: had ? issue.labelIds.filter(id => id !== labelId) : [...issue.labelIds, labelId] }, {
    title: had ? `Removed ${name} from ${issue.identifier}` : `Added ${name} to ${issue.identifier}`
  })
}
</script>

<template>
  <UPopover
    v-if="shown.length > 0 || withAdd"
    v-model:open="open"
    :content="{ align: 'start', side: 'bottom', sideOffset: 4 }"
    :ui="{ content: 'w-64 p-0' }"
  >
    <button
      type="button"
      class="flex min-w-0 flex-wrap items-center gap-1 rounded-full text-start"
      :aria-label="shown.length ? `Labels: ${shown.map(l => l.name).join(', ')}` : 'Add label'"
      @click.stop
    >
      <span
        v-for="label in shown"
        :key="label.id"
        class="inline-flex h-5 max-w-36 items-center gap-1.5 rounded-full border border-default px-2 text-mini text-muted hover:border-accented"
      >
        <IssueLabelDot :color="label.color" />
        <span class="truncate">{{ label.name }}</span>
      </span>
      <span
        v-if="shown.length === 0"
        class="inline-flex h-6 items-center gap-1.5 rounded-full border border-dashed border-default px-2 text-mini text-dimmed hover:text-muted"
      >
        <UIcon
          name="i-lucide-tag"
          class="size-3.5"
        />
        Add label
      </span>
    </button>

    <template #content>
      <IssueLabelMenu
        :selected="issue ? issue.labelIds : labelIds"
        @toggle="toggle"
      />
    </template>
  </UPopover>
</template>
