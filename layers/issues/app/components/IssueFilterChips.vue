<script setup lang="ts">
import type { FilterField, IssueFilters } from '../utils/view'

// Active filters as removable chips: "Status is Todo, In Progress ×".
const filters = defineModel<IssueFilters>('filters', { required: true })

const { team, members, labels } = useIssueContext()
const NAMES: Record<FilterField, string> = { state: 'Status', priority: 'Priority', assignee: 'Assignee', label: 'Labels' }

const chips = computed(() => (Object.keys(NAMES) as FilterField[])
  .filter(field => filters.value[field].length > 0)
  .map((field) => {
    const values = filters.value[field] as (string | number | null)[]
    const names = propertyOptions(field, team.value, members.value, labels.value)
      .filter(option => values.includes(option.value))
      .map(option => option.label)
    return { field, text: `${NAMES[field]} ${values.length > 1 ? 'is any of' : 'is'} ${names.join(', ') || 'Unknown'}` }
  }))

function clear(field?: FilterField) {
  filters.value = field ? { ...filters.value, [field]: [] } : { ...NO_FILTERS }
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
      :key="chip.field"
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
        :aria-label="`Remove ${NAMES[chip.field]} filter`"
        @click="clear(chip.field)"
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
