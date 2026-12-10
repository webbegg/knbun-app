<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'

const props = defineProps<{
  issue: Issue
  team: TeamWithStates
}>()

const context = provideIssueContext(computed(() => props.team))
const { slug, update } = context
const { picker, creator } = useIssueActions(context, () => [props.issue])

useHead({ title: () => `${props.issue.identifier} ${props.issue.title}` })

const teamIssuesPath = computed(() => `/${slug.value}/team/${props.team.key}`)

defineShortcuts({
  escape: () => navigateTo(teamIssuesPath.value)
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
        <div class="mx-auto max-w-[780px]">
          <h1 class="text-2xl font-semibold text-highlighted">
            {{ issue.title }}
          </h1>
          <p
            class="mt-4 whitespace-pre-wrap text-regular"
            :class="issue.description ? 'text-default' : 'text-dimmed'"
          >
            {{ issue.description || 'No description.' }}
          </p>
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
        :initial-state-id="creator.stateId"
      />
    </template>
  </UDashboardPanel>
</template>
