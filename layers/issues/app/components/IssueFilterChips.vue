<script setup lang="ts">
import type { FilterField, IssueFilters } from '../utils/view'
import { issueFilters } from '#layers/workspace/app/utils/issue-extensions'

// Active filters as removable chips: "Status is Todo, In Progress ×".
const filters = defineModel<IssueFilters>('filters', { required: true })

const { optionsFor } = useIssueContext()
const NAMES: Record<FilterField, string> = { state: 'Status', priority: 'Priority', assignee: 'Assignee', project: 'Project', label: 'Labels' }

const chipText = (name: string, values: readonly unknown[], names: string[]) => `${name} ${values.length > 1 ? 'is any of' : 'is'} ${names.join(', ') || 'Unknown'}`

// Filters other layers add (e.g. readiness) show only while their layer is there.
const extra = issueFilters()

const chips = computed(() => [
  ...(Object.keys(NAMES) as FilterField[])
    .filter(field => filters.value[field].length > 0)
    .map((field) => {
      const values = filters.value[field] as (string | number | null)[]
      const names = optionsFor(field).filter(option => values.includes(option.value)).map(option => option.label)
      return { key: field, name: NAMES[field], text: chipText(NAMES[field], values, names) }
    }),
  ...extra
    .filter(filter => (filters.value.extra[filter.id] ?? []).length > 0)
    .map((filter) => {
      const values = filters.value.extra[filter.id]!
      const names = filter.options.filter(option => values.includes(option.value)).map(option => option.label)
      return { key: `extra:${filter.id}`, name: filter.label, text: chipText(filter.label, values, names) }
    })
])

function clear(key?: string) {
  if (key === undefined) {
    filters.value = { ...NO_FILTERS }
  } else if (key.startsWith('extra:')) {
    filters.value = { ...filters.value, extra: { ...filters.value.extra, [key.slice(6)]: [] } }
  } else {
    filters.value = { ...filters.value, [key]: [] }
  }
}
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-1.5"
    role="toolbar"
    aria-label="Active filters"
  >
    <UBadge
      v-for="chip in chips"
      :key="chip.key"
      color="neutral"
      variant="outline"
      class="gap-1 rounded-full py-0.5 ps-2.5 pe-0.5"
    >
      <span class="max-w-80 truncate">{{ chip.text }}</span>
      <UButton
        icon="i-lucide-x"
        color="neutral"
        variant="link"
        size="xs"
        class="p-0.5"
        :aria-label="`Remove ${chip.name} filter`"
        @click="clear(chip.key)"
      />
    </UBadge>
    <UButton
      label="Clear"
      color="neutral"
      variant="link"
      size="xs"
      @click="clear()"
    />
  </div>
</template>
