<script setup lang="ts">
import type { DisplayProperty, ViewGrouping, ViewLayout, ViewOptions, ViewOrdering } from '../utils/view'

// Display options (Shift V): layout, grouping, ordering, toggles and visible properties.
const view = defineModel<ViewOptions>('view', { required: true })
const open = defineModel<boolean>('open', { default: false })

const LAYOUT_ITEMS: { value: ViewLayout, label: string, icon: string }[] = [
  { value: 'list', label: 'List', icon: 'i-lucide-list' },
  { value: 'board', label: 'Board', icon: 'i-lucide-square-kanban' }
]
const GROUPING_ITEMS: { value: ViewGrouping, label: string }[] = [
  { value: 'state', label: 'Status' },
  { value: 'priority', label: 'Priority' },
  { value: 'assignee', label: 'Assignee' },
  { value: 'project', label: 'Project' },
  { value: 'label', label: 'Label' },
  { value: 'none', label: 'No grouping' }
]
const ORDERING_ITEMS: { value: ViewOrdering, label: string }[] = [
  { value: 'priority', label: 'Priority' },
  { value: 'created', label: 'Created' },
  { value: 'updated', label: 'Updated' },
  { value: 'title', label: 'Title' }
]
const PROPERTY_LABELS: Record<DisplayProperty, string> = {
  priority: 'Priority',
  identifier: 'ID',
  state: 'Status',
  labels: 'Labels',
  project: 'Project',
  assignee: 'Assignee',
  created: 'Created'
}

function set<K extends keyof ViewOptions>(key: K, value: ViewOptions[K]) {
  view.value = { ...view.value, [key]: value }
}

function toggleProperty(property: DisplayProperty) {
  const shown = view.value.properties.includes(property)
  // Keep the canonical order so stored views compare equal however they were toggled.
  set('properties', DISPLAY_PROPERTIES.filter(p => p === property ? !shown : view.value.properties.includes(p)))
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'end', sideOffset: 6, onOpenAutoFocus: (event: Event) => event.preventDefault() }"
    :ui="{ content: 'w-80 p-0' }"
  >
    <UTooltip
      text="Display options"
      :kbds="['shift', 'v']"
    >
      <UButton
        icon="i-lucide-sliders-horizontal"
        label="Display"
        color="neutral"
        variant="ghost"
      />
    </UTooltip>

    <template #content>
      <div class="flex flex-col gap-3 p-3 text-small">
        <div
          class="grid grid-cols-2 gap-1 rounded-md bg-muted p-0.5"
          role="radiogroup"
          aria-label="Layout"
        >
          <UButton
            v-for="item in LAYOUT_ITEMS"
            :key="item.value"
            role="radio"
            :aria-checked="view.layout === item.value"
            :icon="item.icon"
            :label="item.label"
            color="neutral"
            :variant="view.layout === item.value ? 'outline' : 'ghost'"
            size="sm"
            class="justify-center"
            :class="view.layout === item.value && 'bg-elevated'"
            @click="set('layout', item.value)"
          />
        </div>

        <div class="grid grid-cols-[1fr_9rem] items-center gap-x-3 gap-y-2">
          <label
            for="view-grouping"
            class="text-muted"
          >Grouping</label>
          <USelect
            id="view-grouping"
            :model-value="view.grouping"
            :items="GROUPING_ITEMS"
            size="sm"
            @update:model-value="set('grouping', $event as ViewGrouping)"
          />
          <label
            for="view-ordering"
            class="text-muted"
          >Ordering</label>
          <USelect
            id="view-ordering"
            :model-value="view.ordering"
            :items="ORDERING_ITEMS"
            size="sm"
            @update:model-value="set('ordering', $event as ViewOrdering)"
          />
        </div>

        <USeparator />

        <USwitch
          :model-value="view.showCompleted"
          label="Show completed issues"
          size="sm"
          @update:model-value="set('showCompleted', $event)"
        />
        <USwitch
          :model-value="view.showEmptyGroups"
          :label="view.layout === 'board' ? 'Show empty columns' : 'Show empty groups'"
          size="sm"
          @update:model-value="set('showEmptyGroups', $event)"
        />

        <USeparator />

        <div>
          <p class="pb-2 text-mini text-dimmed">
            Display properties
          </p>
          <div class="flex flex-wrap gap-1">
            <UButton
              v-for="property in DISPLAY_PROPERTIES"
              :key="property"
              :label="PROPERTY_LABELS[property]"
              :aria-pressed="view.properties.includes(property)"
              color="neutral"
              :variant="view.properties.includes(property) ? 'soft' : 'outline'"
              size="xs"
              class="rounded-full"
              :class="!view.properties.includes(property) && 'text-dimmed'"
              @click="toggleProperty(property)"
            />
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>
