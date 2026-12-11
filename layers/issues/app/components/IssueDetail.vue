<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'

const props = defineProps<{
  issue: Issue
  team: TeamWithStates
}>()

const context = provideIssueContext(computed(() => props.team))
const { slug, update } = context
const { picker, creator, openCreate } = useIssueActions(context, () => [props.issue])

// Sub-issues and the parent come from the team list, so they stay in step with every list edit.
const { data: teamIssues } = useTeamIssuesQuery(slug, () => props.team.key)
const children = computed(() => (teamIssues.value ?? []).filter(i => i.parentId === props.issue.id))
const parent = computed(() => props.issue.parentId ? teamIssues.value?.find(i => i.id === props.issue.parentId) : undefined)

useHead({ title: () => `${props.issue.identifier} ${props.issue.title}` })

const teamIssuesPath = computed(() => `/${slug.value}/team/${props.team.key}`)

// While the help sheet is open, Esc belongs to it.
const helpOpen = useShortcutHelpOpen()
defineShortcuts(computed(() => helpOpen.value ? {} : { escape: () => navigateTo(teamIssuesPath.value) }))

registerShortcutHints('issues:detail', {
  id: 'issues:detail',
  label: 'Issue',
  order: 4,
  hints: [{ label: 'Back to the list', keys: ['escape'] }]
})

const properties = ['state', 'priority', 'assignee'] as const
const labels = { state: 'Status', priority: 'Priority', assignee: 'Assignee' }
</script>

<template>
  <UDashboardPanel
    id="issue-detail"
    :ui="{ body: 'p-0 sm:p-0 lg:flex-row gap-0' }"
  >
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <NuxtLink
            :to="teamIssuesPath"
            class="text-muted hover:text-highlighted"
          >
            {{ team.name }}
          </NuxtLink>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3 text-dimmed"
          />
          <span class="text-highlighted">{{ issue.identifier }}</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <article class="min-w-0 flex-1 overflow-y-auto px-6 py-8">
        <div class="mx-auto max-w-[780px] space-y-8">
          <div class="space-y-3">
            <NuxtLink
              v-if="parent"
              :to="`/${slug}/issue/${parent.identifier}`"
              class="inline-flex max-w-full items-center gap-1.5 text-mini text-muted hover:text-highlighted"
            >
              <UIcon
                name="i-lucide-corner-left-up"
                class="size-3.5 shrink-0"
              />
              <span class="shrink-0">Sub-issue of {{ parent.identifier }}</span>
              <span class="truncate text-dimmed">{{ parent.title }}</span>
            </NuxtLink>
            <h1 class="sr-only">
              {{ issue.title }}
            </h1>
            <IssueTitleField
              :title="issue.title"
              @save="update([issue], { title: $event })"
            />
            <IssueDescription
              :key="issue.id"
              :issue="issue"
            />
          </div>

          <IssueSubIssues
            :children="children"
            @create="openCreate({}, issue)"
          />

          <USeparator />

          <IssueActivity
            :key="issue.id"
            :issue="issue"
            :team-issues="teamIssues ?? []"
          />
        </div>
      </article>

      <aside
        class="shrink-0 border-default p-4 lg:w-72 lg:border-s"
        aria-label="Properties"
      >
        <p class="pb-2 text-mini font-medium text-dimmed">
          Properties
        </p>
        <dl class="grid grid-cols-[5.5rem_1fr] items-center gap-y-1.5">
          <template
            v-for="kind in properties"
            :key="kind"
          >
            <dt class="text-small text-muted">
              {{ labels[kind] }}
            </dt>
            <dd>
              <IssuePropertyChip
                :kind="kind"
                :value="propertyValue(issue, kind)"
                with-label
                @select="update([issue], propertyPatch(kind, $event))"
              />
            </dd>
          </template>
        </dl>
      </aside>

      <IssuePropertyModal
        v-model:open="picker.open"
        :kind="picker.kind"
        :targets="picker.targets"
      />
      <IssueCreateModal
        v-model:open="creator.open"
        :initial="creator.initial"
        :parent="creator.parent"
      />
    </template>
  </UDashboardPanel>
</template>
