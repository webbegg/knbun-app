<script setup lang="ts">
import { groupIssuesByState } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'

// The team's issues grouped by status, driven from the keyboard:
// J/K or arrows move, X selects, Space peeks, Enter opens, Esc clears;
// C/S/P/A/I come from useIssueActions and also show up in the palette.
const props = defineProps<{ team: TeamWithStates }>()

const context = provideIssueContext(computed(() => props.team))
const { slug } = context
const { data: issues, error, isPending } = useTeamIssuesQuery(slug, () => props.team.key)

const groups = computed(() => groupIssuesByState(props.team.states, issues.value ?? []).filter(g => g.issues.length > 0))
const orderedIssues = computed(() => groups.value.flatMap(g => g.issues))
const orderedIds = computed(() => orderedIssues.value.map(i => i.id))
const byId = computed(() => new Map(orderedIssues.value.map(i => [i.id, i])))

const focusedId = ref<string | null>(null)
const selected = ref<Set<string>>(new Set())
const peekOpen = ref(false)

const focusedIssue = computed(() => focusedId.value ? byId.value.get(focusedId.value) : undefined)
const selectedCount = computed(() => orderedIds.value.filter(id => selected.value.has(id)).length)

const targets = (): Issue[] => actionTargets(orderedIds.value, selected.value, focusedId.value)
  .map(id => byId.value.get(id))
  .filter((issue): issue is Issue => !!issue)

const { picker, creator, openPicker, openCreate } = useIssueActions(context, targets)

function move(delta: number) {
  focusedId.value = stepFocus(orderedIds.value, focusedId.value, delta)
  nextTick(() => document.querySelector(`[data-issue-id="${focusedId.value}"]`)?.scrollIntoView({ block: 'nearest' }))
}

function toggle(id: string) {
  selected.value = toggleSelected(selected.value, id)
}

function openIssue(issue: Issue | undefined) {
  if (issue && issue.number > 0) {
    navigateTo(`/${slug.value}/issue/${issue.identifier}`)
  }
}

// Enter and Space keep their native meaning on a focused button or link (e.g. a property chip).
const onControl = () => !!document.activeElement?.closest('button, a, [role="button"], [role="checkbox"]')

defineShortcuts({
  'j': () => move(1),
  'k': () => move(-1),
  'arrowdown': () => move(1),
  'arrowup': () => move(-1),
  'x': () => focusedId.value && toggle(focusedId.value),
  ' ': () => !onControl() && focusedId.value && (peekOpen.value = !peekOpen.value),
  'enter': () => !onControl() && openIssue(focusedIssue.value),
  'escape': () => {
    if (peekOpen.value) {
      peekOpen.value = false
    } else {
      selected.value = new Set()
    }
  }
})
</script>

<template>
  <UDashboardPanel
    id="team-issues"
    :ui="{ body: 'relative p-0 sm:p-0 gap-0' }"
  >
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <span class="text-muted">{{ team.name }}</span>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3 text-dimmed"
          />
          <span class="text-highlighted">Issues</span>
        </template>
        <template #right>
          <UTooltip
            text="Create new issue"
            :kbds="['c']"
          >
            <UButton
              icon="i-lucide-square-pen"
              color="neutral"
              variant="ghost"
              aria-label="Create new issue"
              @click="openCreate()"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="isPending"
        class="space-y-px"
      >
        <USkeleton
          v-for="i in 8"
          :key="i"
          class="h-11 w-full rounded-none"
        />
      </div>

      <p
        v-else-if="error"
        class="py-12 text-center text-muted"
      >
        Couldn't load issues.
      </p>

      <div
        v-else-if="orderedIssues.length === 0"
        class="flex flex-col items-center gap-3 py-24 text-center"
      >
        <UIcon
          name="i-lucide-layers"
          class="size-8 text-dimmed"
        />
        <p class="text-muted">
          No issues in {{ team.name }} yet.
        </p>
        <UButton
          label="Create issue"
          @click="openCreate()"
        >
          <template #trailing>
            <UKbd
              value="c"
              color="primary"
              variant="solid"
            />
          </template>
        </UButton>
      </div>

      <div
        v-else
        role="grid"
        :aria-label="`${team.name} issues`"
        :aria-rowcount="orderedIssues.length"
      >
        <section
          v-for="group in groups"
          :key="group.state.id"
          :aria-label="group.state.name"
        >
          <header class="sticky top-0 z-[1] flex h-9 items-center gap-2 border-b border-muted bg-muted ps-4 pe-2">
            <WorkflowStateIcon
              :type="group.state.type"
              :color="group.state.color"
            />
            <span class="font-medium text-highlighted">{{ group.state.name }}</span>
            <span class="text-dimmed tabular-nums">{{ group.issues.length }}</span>
            <UButton
              icon="i-lucide-plus"
              color="neutral"
              variant="ghost"
              size="xs"
              class="ms-auto"
              :aria-label="`Create issue in ${group.state.name}`"
              @click="openCreate(group.state.id)"
            />
          </header>
          <IssueRow
            v-for="issue in group.issues"
            :key="issue.id"
            :issue="issue"
            :focused="issue.id === focusedId"
            :selected="selected.has(issue.id)"
            @focus="focusedId = issue.id"
            @toggle-select="toggle(issue.id)"
            @open="openIssue(issue)"
          />
        </section>
      </div>

      <IssuePeek
        v-if="peekOpen && focusedIssue"
        :issue="focusedIssue"
      />

      <Transition
        enter-from-class="translate-y-2 opacity-0"
        leave-to-class="translate-y-2 opacity-0"
        enter-active-class="transition duration-100"
        leave-active-class="transition duration-100"
      >
        <div
          v-if="selectedCount > 0"
          class="pointer-events-auto absolute inset-x-0 bottom-4 z-10 mx-auto flex w-fit items-center gap-1 rounded-full border border-default bg-elevated py-1 pe-1 ps-3 shadow-xl"
          role="toolbar"
          aria-label="Selection actions"
        >
          <span class="pe-2 text-small text-highlighted">{{ selectedCount }} selected</span>
          <UButton
            v-for="kind in (['state', 'priority', 'assignee'] as const)"
            :key="kind"
            color="neutral"
            variant="ghost"
            :label="PROPERTY_META[kind].label"
            class="rounded-full"
            @click="openPicker(kind)"
          >
            <template #trailing>
              <UKbd :value="PROPERTY_META[kind].shortcut" />
            </template>
          </UButton>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            class="rounded-full"
            aria-label="Clear selection"
            @click="selected = new Set()"
          />
        </div>
      </Transition>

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
