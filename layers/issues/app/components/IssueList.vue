<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { DisplayProperty, IssueGroup } from '../utils/view'

// The list layout: sticky group headers, dense rows. State lives in IssueTeamView.
defineProps<{
  label: string
  groups: IssueGroup[]
  focusedId: string | null
  selected: ReadonlySet<string>
  properties: readonly DisplayProperty[]
  total: number
}>()
const emit = defineEmits<{
  focus: [id: string]
  toggle: [id: string]
  open: [issue: Issue]
  create: [group: IssueGroup]
}>()
</script>

<template>
  <div
    role="grid"
    :aria-label="label"
    :aria-rowcount="total"
  >
    <section
      v-for="group in groups"
      :key="group.key"
      :aria-label="group.label"
    >
      <header class="sticky top-0 z-[1] flex h-9 items-center gap-2 border-b border-muted bg-muted ps-4 pe-2">
        <IssuePropertyIcon
          v-if="group.kind"
          :kind="group.kind"
          :value="group.value"
        />
        <span class="font-medium text-highlighted">{{ group.label }}</span>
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
      <IssueRow
        v-for="issue in group.issues"
        :key="issue.id"
        :issue="issue"
        :focused="issue.id === focusedId"
        :selected="selected.has(issue.id)"
        :properties="properties"
        @focus="emit('focus', issue.id)"
        @toggle-select="emit('toggle', issue.id)"
        @open="emit('open', issue)"
      />
    </section>
  </div>
</template>
