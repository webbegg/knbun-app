<script setup lang="ts">
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import type { ProjectStatus } from '#layers/workspace/shared/domain'

// Status, lead and target date as compact controls, for the create modal and the project page.
const props = defineProps<{
  status: ProjectStatus
  leadId: string | null
  targetDate: string | null
}>()
const emit = defineEmits<{
  'update:status': [ProjectStatus]
  'update:leadId': [string | null]
  'update:targetDate': [string | null]
}>()

const { data: shell } = useCurrentWorkspace()

const statusItems = PROJECT_STATUSES.map(s => ({ label: s.label, value: s.value }))
const NO_LEAD = '__none__'
const leadItems = computed(() => [
  { label: 'No lead', value: NO_LEAD },
  ...(shell.value?.members ?? []).map(m => ({ label: m.name, value: m.id }))
])
const leadName = computed(() => shell.value?.members.find(m => m.id === props.leadId)?.name)
const statusLabel = computed(() => PROJECT_STATUSES.find(s => s.value === props.status)?.label)

const dateLabel = computed(() => props.targetDate
  ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${props.targetDate}T00:00:00Z`))
  : 'Target date')
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5">
    <USelectMenu
      :model-value="status"
      :items="statusItems"
      value-key="value"
      :search-input="false"
      size="xs"
      variant="outline"
      class="rounded-full"
      aria-label="Status"
      :ui="{ base: 'rounded-full text-mini', content: 'min-w-40' }"
      @update:model-value="emit('update:status', $event as ProjectStatus)"
    >
      <template #default>
        <span class="flex items-center gap-1.5">
          <ProjectStatusIcon :status="status" />
          {{ statusLabel }}
        </span>
      </template>
      <template #item-leading="{ item }">
        <ProjectStatusIcon :status="(item as { value: ProjectStatus }).value" />
      </template>
    </USelectMenu>

    <USelectMenu
      :model-value="leadId ?? NO_LEAD"
      :items="leadItems"
      value-key="value"
      size="xs"
      variant="outline"
      aria-label="Lead"
      :search-input="{ placeholder: 'Set lead…' }"
      :ui="{ base: 'rounded-full text-mini', content: 'min-w-48' }"
      @update:model-value="emit('update:leadId', $event === NO_LEAD ? null : String($event))"
    >
      <template #default>
        <span class="flex items-center gap-1.5">
          <UIcon
            name="i-lucide-user-round"
            class="size-3.5 text-dimmed"
          />
          {{ leadName ?? 'Lead' }}
        </span>
      </template>
    </USelectMenu>

    <UPopover :content="{ align: 'start' }">
      <UButton
        color="neutral"
        variant="outline"
        size="xs"
        icon="i-lucide-calendar"
        :label="dateLabel"
        aria-label="Target date"
        class="rounded-full text-mini"
        :class="!targetDate && 'text-dimmed'"
      />
      <template #content>
        <div class="flex items-center gap-2 p-2">
          <UInput
            type="date"
            size="sm"
            aria-label="Pick a target date"
            :model-value="targetDate ?? ''"
            @update:model-value="emit('update:targetDate', String($event) || null)"
          />
          <UButton
            v-if="targetDate"
            color="neutral"
            variant="ghost"
            size="sm"
            label="Clear"
            @click="emit('update:targetDate', null)"
          />
        </div>
      </template>
    </UPopover>
  </div>
</template>
