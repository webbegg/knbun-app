<script setup lang="ts">
import { TRASH_DAYS } from '#layers/issues/shared/domain'
import { ancestorsOfIssue } from '#layers/issues/shared/detail'
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'

const props = defineProps<{
  issue: Issue
  team: TeamWithStates
}>()

const context = provideIssueContext(computed(() => props.team))
const { slug, update, memberById, readOnly } = context
// A deleted issue is read-only: no command acts on it until it's restored.
const deleted = computed(() => props.issue.deletedAt !== null)
// So is every issue of an archived team.
const frozen = computed(() => deleted.value || readOnly.value)
const { picker, labeler, creator, openCreate } = useIssueActions(context, () => deleted.value ? [] : [props.issue])

const restoring = ref(false)
async function restore() {
  restoring.value = true
  await context.restore(props.issue).catch(() => {}).finally(() => (restoring.value = false))
}
const deletedBy = computed(() => props.issue.deletedBy ? memberById.value.get(props.issue.deletedBy)?.name ?? 'a former member' : 'someone')
const deletedOn = computed(() => props.issue.deletedAt ? new Date(props.issue.deletedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '')

registerCommands('issues:trash', () => ({
  id: 'issues:trash',
  label: 'Issue',
  order: 6,
  items: deleted.value && !readOnly.value
    ? [{ id: 'issue-restore', label: `Restore ${props.issue.identifier}`, icon: 'i-lucide-archive-restore', onSelect: restore }]
    : []
}))

// Sub-issues and the parent come from the team list, so they stay in step with every list edit.
const { data: teamIssues } = useTeamIssuesQuery(slug, () => props.team.key)
const children = computed(() => (teamIssues.value ?? []).filter(i => i.parentId === props.issue.id))
const parent = computed(() => props.issue.parentId ? teamIssues.value?.find(i => i.id === props.issue.parentId) : undefined)
// Its parents, top one first, so the breadcrumb traces where it sits. Until the team list
// is in, nothing is shown, rather than a false cut.
const path = computed(() => teamIssues.value ? ancestorsOfIssue(teamIssues.value, props.issue) : { chain: [], cut: false })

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

const properties = ['state', 'priority', 'assignee', 'project'] as const
const labels = { state: 'Status', priority: 'Priority', assignee: 'Assignee', project: 'Project' }
</script>

<template>
  <UDashboardPanel
    id="issue-detail"
    :ui="{ body: 'p-0 sm:p-0 lg:flex-row gap-0' }"
  >
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <nav
            aria-label="Breadcrumb"
            class="flex min-w-0 items-center gap-1.5"
          >
            <NuxtLink
              :to="teamIssuesPath"
              class="truncate text-muted hover:text-highlighted"
            >
              {{ team.name }}
            </NuxtLink>
            <template v-if="path.cut">
              <UIcon
                name="i-lucide-chevron-right"
                class="size-3.5 shrink-0 text-dimmed"
              />
              <span
                class="shrink-0 text-dimmed"
                title="A parent issue above here was deleted"
              ><span aria-hidden="true">…</span><span class="sr-only">A deleted parent issue</span></span>
            </template>
            <template
              v-for="ancestor in path.chain"
              :key="ancestor.id"
            >
              <UIcon
                name="i-lucide-chevron-right"
                class="size-3.5 shrink-0 text-dimmed"
              />
              <NuxtLink
                :to="`/${slug}/issue/${ancestor.identifier}`"
                :title="`${ancestor.identifier} ${ancestor.title}`"
                class="truncate text-muted hover:text-highlighted"
              >
                {{ ancestor.identifier }}
              </NuxtLink>
            </template>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 shrink-0 text-dimmed"
            />
            <span
              class="shrink-0 text-highlighted"
              aria-current="page"
            >{{ issue.identifier }}</span>
          </nav>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <article class="min-w-0 flex-1 overflow-y-auto px-6 py-8">
        <IssueArchivedNotice
          v-if="readOnly"
          class="mx-auto mb-6 max-w-[780px]"
          :slug="slug"
          :team="team"
        />
        <UAlert
          v-if="deleted"
          class="mx-auto mb-6 max-w-[780px]"
          color="error"
          variant="subtle"
          icon="i-lucide-trash-2"
          :title="`Deleted by ${deletedBy} on ${deletedOn}`"
          :description="`It stays in Recently deleted for ${TRASH_DAYS} days, then it's gone for good. Its number won't be reused.`"
          :actions="readOnly ? [] : [{ label: 'Restore', color: 'neutral', variant: 'outline', icon: 'i-lucide-archive-restore', loading: restoring, onClick: restore }]"
        />
        <div
          class="mx-auto max-w-[780px] space-y-8"
          :inert="frozen"
          :class="{ 'opacity-60': deleted }"
        >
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
        :class="{ 'opacity-60': deleted }"
        :inert="frozen"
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
          <template v-if="issue.projectId">
            <dt class="text-small text-muted">
              Milestone
            </dt>
            <dd>
              <IssueMilestoneChip :issue="issue" />
            </dd>
          </template>
          <dt class="self-start pt-0.5 text-small text-muted">
            Labels
          </dt>
          <dd>
            <IssueLabels
              :label-ids="issue.labelIds"
              :issue="issue"
              with-add
            />
          </dd>
        </dl>
      </aside>

      <IssuePropertyModal
        v-model:open="picker.open"
        :kind="picker.kind"
        :targets="picker.targets"
      />
      <IssueLabelModal
        v-model:open="labeler.open"
        :targets="labeler.targets"
      />
      <IssueCreateModal
        v-model:open="creator.open"
        :initial="creator.initial"
        :parent="creator.parent"
      />
    </template>
  </UDashboardPanel>
</template>
