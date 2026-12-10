<script setup lang="ts">
import { compareIssues } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'

// Sub-issues with a progress count; each row keeps its inline status chip.
const props = defineProps<{ children: readonly Issue[] }>()
const emit = defineEmits<{ create: [] }>()

const { slug, team, memberById, update } = useIssueContext()

const sorted = computed(() => [...props.children].sort(compareIssues))
const progress = computed(() => subIssueProgress(props.children, team.value.states))
const issuePath = (issue: Issue) => `/${slug.value}/issue/${issue.identifier}`
</script>

<template>
  <section aria-label="Sub-issues">
    <header class="flex items-center gap-2 pb-1">
      <h2 class="text-small font-medium text-muted">
        Sub-issues
      </h2>
      <span
        v-if="progress.total"
        class="text-mini text-dimmed tabular-nums"
      >{{ progress.done }}/{{ progress.total }}</span>
      <UButton
        icon="i-lucide-plus"
        color="neutral"
        variant="ghost"
        size="xs"
        square
        aria-label="Add sub-issue"
        class="ms-auto"
        @click="emit('create')"
      />
    </header>

    <ul
      v-if="sorted.length"
      class="divide-y divide-default overflow-hidden rounded-md border border-default"
    >
      <li
        v-for="child in sorted"
        :key="child.id"
        class="flex h-9 items-center gap-2 px-2 hover:bg-elevated/60"
      >
        <IssuePropertyChip
          kind="state"
          :value="child.stateId"
          @select="update([child], { stateId: String($event) })"
        />
        <NuxtLink
          :to="child.number ? issuePath(child) : undefined"
          class="flex min-w-0 flex-1 items-center gap-2"
        >
          <span class="w-12 shrink-0 text-mini text-dimmed tabular-nums">{{ child.identifier }}</span>
          <span class="truncate text-small text-default">{{ child.title }}</span>
        </NuxtLink>
        <IssueAssigneeAvatar :member="child.assigneeId ? memberById.get(child.assigneeId) : null" />
      </li>
    </ul>
    <button
      v-else
      type="button"
      class="w-full rounded-md border border-dashed border-default px-3 py-2 text-left text-small text-dimmed hover:text-muted"
      @click="emit('create')"
    >
      Add sub-issues to break this down
    </button>
  </section>
</template>
