<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import type { IssueCreateDefaults } from '../composables/useIssueActions'
import type { IssueGroup } from '../utils/view'
import { issueFilters } from '#layers/workspace/app/utils/issue-extensions'

// A team's issues as a list or a board (Ctrl B), with filters (F) and display options (Shift V)
// remembered per team. Keyboard: J/K or arrows move (←/→ across board columns), X selects,
// Space peeks, Enter opens, Esc clears; C/S/P/A/L/I come from useIssueActions.
const props = defineProps<{ team: TeamWithStates }>()

const context = provideIssueContext(computed(() => props.team))
const { slug, members, labels, projects, readOnly } = context
const { data: issues, error, isPending } = useTeamIssuesQuery(slug, () => props.team.key)
const view = useViewOptions(slug, () => props.team.key)

// Filters other layers add (e.g. readiness): each one's matcher for this team.
const extraMatchers = issueFilters().map(filter => [filter.id, filter.useMatcher(slug, () => props.team.key)] as const)
const matchers = computed(() => Object.fromEntries(extraMatchers.map(([id, matcher]) => [id, matcher.value])))
const groups = computed(() => buildGroups(issues.value ?? [], view.value, props.team, members.value, labels.value, projects.value, matchers.value))
const isBoard = computed(() => view.value.layout === 'board')
// Grouped by label, an issue with several labels shows in several groups: list it once.
const visibleIssues = computed(() => [...new Map(groups.value.flatMap(g => g.issues).map(i => [i.id, i])).values()])
const orderedIds = computed(() => visibleIssues.value.map(i => i.id))
const byId = computed(() => new Map(visibleIssues.value.map(i => [i.id, i])))
// The focus grid: board columns, or the whole list as one column.
const columns = computed(() => isBoard.value ? groups.value.map(g => g.issues.map(i => i.id)) : [orderedIds.value])
const hasFilters = computed(() => activeFilterCount(view.value.filters) > 0)
const hasIssues = computed(() => (issues.value?.length ?? 0) > 0)

const focusedId = ref<string | null>(null)
const selected = ref<Set<string>>(new Set())
const peekOpen = ref(false)
const filterOpen = ref(false)
const displayOpen = ref(false)

const focusedIssue = computed(() => focusedId.value ? byId.value.get(focusedId.value) : undefined)
const selectedCount = computed(() => orderedIds.value.filter(id => selected.value.has(id)).length)

const targets = (): Issue[] => actionTargets(orderedIds.value, selected.value, focusedId.value)
  .map(id => byId.value.get(id))
  .filter((issue): issue is Issue => !!issue)

const { picker, labeler, creator, openPicker, openLabels, openCreate } = useIssueActions(context, targets)

function move(dx: number, dy: number) {
  focusedId.value = stepFocus2D(columns.value, focusedId.value, dx, dy)
  nextTick(() => document.querySelector(`[data-issue-id="${focusedId.value}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
}

function toggle(id: string) {
  selected.value = toggleSelected(selected.value, id)
}

function openIssue(issue: Issue | undefined) {
  if (issue && issue.number > 0) {
    navigateTo(`/${slug.value}/issue/${issue.identifier}`)
  }
}

function createIn(group: IssueGroup) {
  openCreate((dropPatch(view.value.grouping, group.value) ?? {}) as IssueCreateDefaults)
}

/** A board drop: set the column's value on every moved issue (with labels, in place of the one it left). */
function moveTo(ids: string[], group: IssueGroup, from: IssueGroup) {
  if (!group.kind || group.stale) {
    return
  }
  const grouping = view.value.grouping
  const moved = ids.map(id => byId.value.get(id)).filter((issue): issue is Issue => !!issue)
  context.update(moved, issue => movePatch(grouping, issue, from.value, group.value))
}

function setLayout(layout: 'list' | 'board') {
  view.value = { ...view.value, layout }
  nextTick(() => focusedId.value && document.querySelector(`[data-issue-id="${focusedId.value}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
}

function clearFilters() {
  view.value = { ...view.value, filters: { ...NO_FILTERS } }
}

registerCommands('issues:view', () => ({
  id: 'view',
  label: 'View',
  order: 6,
  items: [
    {
      id: 'view-toggle-layout',
      label: isBoard.value ? 'Switch to list' : 'Switch to board',
      icon: isBoard.value ? 'i-lucide-list' : 'i-lucide-square-kanban',
      shortcut: 'meta_b',
      onSelect: () => setLayout(isBoard.value ? 'list' : 'board')
    },
    { id: 'view-display', label: 'Display options…', icon: 'i-lucide-sliders-horizontal', shortcut: 'shift_v', onSelect: () => { displayOpen.value = true } },
    { id: 'view-filter', label: 'Filter…', icon: 'i-lucide-list-filter', shortcut: 'f', onSelect: () => { filterOpen.value = true } },
    {
      id: 'view-completed',
      label: view.value.showCompleted ? 'Hide completed issues' : 'Show completed issues',
      icon: 'i-lucide-circle-check',
      onSelect: () => { view.value = { ...view.value, showCompleted: !view.value.showCompleted } }
    },
    ...(hasFilters.value ? [{ id: 'view-clear-filters', label: 'Clear filters', icon: 'i-lucide-filter-x', onSelect: clearFilters }] : [])
  ]
}))

// Enter and Space keep their native meaning on a focused control (a property chip, a menu item).
const onControl = () => !!document.activeElement?.closest('button, a, [role="button"], [role="checkbox"], [role^="menuitem"], [role="option"]')

// A bound shortcut calls preventDefault(), and Reka overlays ignore keys that were already
// handled (Esc wouldn't close them). So while one of the view's overlays is open the view
// binds nothing, and Esc is bound only when it has something to clear.
const helpOpen = useShortcutHelpOpen()
const overlayOpen = computed(() => filterOpen.value || displayOpen.value || picker.open || labeler.open || creator.open || helpOpen.value)
const escapeHasWork = computed(() => peekOpen.value || selected.value.size > 0)

registerShortcutHints('issues:list', () => ({
  id: 'issues:list',
  label: isBoard.value ? 'Board' : 'List',
  order: 4,
  hints: [
    { label: 'Next issue', keys: ['j', 'arrowdown'] },
    { label: 'Previous issue', keys: ['k', 'arrowup'] },
    ...(isBoard.value ? [{ label: 'Previous / next column', keys: ['arrowleft', 'arrowright'] }] : []),
    { label: 'Select issue', keys: ['x'] },
    { label: 'Peek issue', keys: ['space'] },
    { label: 'Open issue', keys: ['enter'] },
    { label: 'Close peek, then clear selection', keys: ['escape'] }
  ]
}))

defineShortcuts(computed(() => overlayOpen.value
  ? {}
  : {
      'j': () => move(0, 1),
      'k': () => move(0, -1),
      'arrowdown': () => move(0, 1),
      'arrowup': () => move(0, -1),
      'arrowright': () => isBoard.value && move(1, 0),
      'arrowleft': () => isBoard.value && move(-1, 0),
      'x': () => focusedId.value && toggle(focusedId.value),
      ' ': () => !onControl() && focusedId.value && (peekOpen.value = !peekOpen.value),
      'enter': () => !onControl() && openIssue(focusedIssue.value),
      'escape': escapeHasWork.value && (() => {
        if (peekOpen.value) {
          peekOpen.value = false
        } else {
          selected.value = new Set()
        }
      })
    }))
</script>

<template>
  <UDashboardPanel
    id="team-issues"
    :ui="{ body: 'relative p-0 sm:p-0 gap-0' }"
  >
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <AppBreadcrumb :items="[{ label: team.name }, { label: 'Issues' }]" />
        </template>
        <template #right>
          <IssueFilterMenu
            v-model:filters="view.filters"
            v-model:open="filterOpen"
          />
          <IssueDisplayOptions
            v-model:view="view"
            v-model:open="displayOpen"
          />
          <UTooltip
            v-if="!readOnly"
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
      <div
        v-if="readOnly"
        class="border-b border-default px-4 py-3"
      >
        <IssueArchivedNotice
          :slug="slug"
          :team="team"
        />
      </div>
      <UDashboardToolbar
        v-if="hasFilters"
        :ui="{ root: 'min-h-11' }"
      >
        <IssueFilterChips v-model:filters="view.filters" />
      </UDashboardToolbar>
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
        v-else-if="!hasIssues"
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
          v-if="!readOnly"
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
        v-else-if="visibleIssues.length === 0 && !(isBoard && groups.length > 0)"
        class="flex flex-col items-center gap-3 py-24 text-center"
      >
        <UIcon
          name="i-lucide-list-filter"
          class="size-8 text-dimmed"
        />
        <p class="text-muted">
          No issues match this view.
        </p>
        <UButton
          v-if="hasFilters"
          label="Clear filters"
          color="neutral"
          variant="outline"
          @click="clearFilters"
        />
      </div>

      <IssueBoard
        v-else-if="isBoard"
        :label="`${team.name} issues`"
        :groups="groups"
        :focused-id="focusedId"
        :selected="selected"
        :properties="view.properties"
        :droppable="view.grouping !== 'none' && !readOnly"
        @focus="focusedId = $event"
        @toggle="toggle"
        @open="openIssue"
        @create="createIn"
        @move="moveTo"
      />

      <IssueList
        v-else
        :label="`${team.name} issues`"
        :groups="groups"
        :focused-id="focusedId"
        :selected="selected"
        :properties="view.properties"
        :total="visibleIssues.length"
        @focus="focusedId = $event"
        @toggle="toggle"
        @open="openIssue"
        @create="createIn"
      />

      <IssuePeek
        v-if="peekOpen && focusedIssue"
        :issue="focusedIssue"
      />

      <Transition
        enter-from-class="translate-y-2 opacity-0"
        leave-to-class="translate-y-2 opacity-0"
        enter-active-class="transition duration-(--kn-dur-quick) ease-snappy"
        leave-active-class="transition duration-(--kn-dur-quick) ease-snappy"
      >
        <div
          v-if="selectedCount > 0 && !readOnly"
          class="pointer-events-auto absolute inset-x-0 bottom-4 z-10 mx-auto flex w-fit items-center gap-1 rounded-full border border-default bg-elevated py-1 pe-1 ps-3 shadow-xl"
          role="toolbar"
          aria-label="Selection actions"
        >
          <span class="pe-2 text-small text-highlighted">{{ selectedCount }} selected</span>
          <UButton
            v-for="kind in (['state', 'priority', 'assignee', 'project'] as const)"
            :key="kind"
            color="neutral"
            variant="ghost"
            :label="PROPERTY_META[kind].label"
            class="rounded-full"
            @click="openPicker(kind)"
          >
            <template #trailing>
              <UKbd
                v-for="key in shortcutToKbds(PROPERTY_META[kind].shortcut)"
                :key="key"
                :value="key"
              />
            </template>
          </UButton>
          <UButton
            color="neutral"
            variant="ghost"
            :label="LABEL_META.label"
            class="rounded-full"
            @click="openLabels()"
          >
            <template #trailing>
              <UKbd :value="LABEL_META.shortcut" />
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
      <IssueLabelModal
        v-model:open="labeler.open"
        :targets="labeler.targets"
      />
      <IssueCreateModal
        v-model:open="creator.open"
        :initial="creator.initial"
      />
    </template>
  </UDashboardPanel>
</template>
