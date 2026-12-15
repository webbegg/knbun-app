<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { FilterField, IssueFilters } from '../utils/view'
import { issueFilters } from '#layers/workspace/app/utils/issue-extensions'

// Filter (F): Status / Priority / Assignee / Project / Labels submenus of checkboxes. Values OR within a field.
const filters = defineModel<IssueFilters>('filters', { required: true })
const open = defineModel<boolean>('open', { default: false })

const { optionsFor } = useIssueContext()

const FIELDS: { field: FilterField, label: string, icon: string }[] = [
  { field: 'state', label: 'Status', icon: 'i-lucide-circle-dot' },
  { field: 'priority', label: 'Priority', icon: 'i-lucide-signal-high' },
  { field: 'assignee', label: 'Assignee', icon: 'i-lucide-user-round' },
  { field: 'project', label: 'Project', icon: 'i-lucide-box' },
  { field: 'label', label: 'Labels', icon: 'i-lucide-tag' }
]

type OptionValue = string | number | null
const optionValue = (item: DropdownMenuItem) => item.value as OptionValue

const count = computed(() => activeFilterCount(filters.value))

// Filters other layers add (e.g. readiness), after the core fields.
const extra = issueFilters()

const items = computed<DropdownMenuItem[]>(() => [
  ...FIELDS.map(({ field, label, icon }) => ({
    label,
    icon,
    children: optionsFor(field).map(option => ({
      label: option.label,
      type: 'checkbox' as const,
      kind: field,
      value: option.value,
      checked: (filters.value[field] as (string | number | null)[]).includes(option.value),
      // Keep the menu open so several values can be ticked in a row.
      onSelect: (event: Event) => event.preventDefault(),
      onUpdateChecked: () => {
        filters.value = toggleFilterValue(filters.value, field, option.value as never)
      }
    }))
  })),
  ...extra.map(filter => ({
    label: filter.label,
    icon: filter.icon,
    children: filter.options.map(option => ({
      label: option.label,
      type: 'checkbox' as const,
      checked: (filters.value.extra[filter.id] ?? []).includes(option.value),
      onSelect: (event: Event) => event.preventDefault(),
      onUpdateChecked: () => {
        filters.value = toggleExtraFilter(filters.value, filter.id, option.value)
      }
    }))
  }))
])
</script>

<template>
  <UDropdownMenu
    v-model:open="open"
    :items="items"
    :content="{ align: 'end' }"
    :ui="{ content: 'min-w-48' }"
  >
    <UTooltip
      text="Filter"
      :kbds="['f']"
    >
      <UButton
        icon="i-lucide-list-filter"
        color="neutral"
        :variant="count > 0 ? 'soft' : 'ghost'"
        :label="count > 0 ? String(count) : undefined"
        aria-label="Filter"
      />
    </UTooltip>

    <template #item-leading="{ item }">
      <IssuePropertyIcon
        v-if="'kind' in item && item.kind"
        :kind="item.kind as FilterField"
        :value="optionValue(item)"
      />
      <UIcon
        v-else-if="item.icon"
        :name="item.icon"
        class="size-4 text-dimmed"
      />
    </template>
  </UDropdownMenu>
</template>
