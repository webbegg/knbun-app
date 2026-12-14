<script setup lang="ts">
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import { isOnProject } from '#layers/projects/shared/projects'
import type { Member } from '#layers/workspace/shared/types'

defineOptions({ name: 'ProjectsPage' })

/** Every project of the workspace, or only yours: status, name, lead, members, target date, health and progress. */
const { slug, data: shell } = useCurrentWorkspace()
const { user } = useUserSession()
// isPending: only before the first data. isLoading is true on every refetch (e.g. live updates).
const { data: projects, isPending } = useProjectsQuery(slug)

useHead({ title: 'Projects' })

const createOpen = ref(false)
const route = useRoute()
watch(() => route.query.new, (value) => {
  if (value) {
    createOpen.value = true
    navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
  }
}, { immediate: true })

/** "My projects": those you lead or are a member of. Kept in the URL, so it survives a reload. */
const mine = computed({
  get: () => route.query.filter === 'mine',
  set: value => navigateTo({ query: { ...route.query, filter: value ? 'mine' : undefined } }, { replace: true })
})
const shown = computed(() => (projects.value ?? []).filter(p => !mine.value || isOnProject(p, user.value?.id ?? '')))

/** In status order (in progress first, like Linear), then by name. */
const STATUS_ORDER = ['started', 'planned', 'paused', 'backlog', 'completed', 'canceled']
const sorted = computed(() => [...shown.value].sort((a, b) =>
  STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })))

const statusLabel = (status: string) => PROJECT_STATUSES.find(s => s.value === status)?.label ?? status
const leadName = (id: string | null) => id ? shell.value?.members.find(m => m.id === id)?.name : undefined
const leadMember = (id: string | null) => id ? shell.value?.members.find(m => m.id === id) ?? null : null
const MEMBERS_SHOWN = 3
const membersOf = (ids: readonly string[]) => ids.map(id => shell.value?.members.find(m => m.id === id)).filter((m): m is Member => m !== undefined)
const formatDate = (day: string) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))

registerCommands('projects:page', () => ({
  id: 'projects-page',
  label: 'Projects',
  order: 4,
  items: [
    { id: 'projects-create', label: 'Create project', icon: 'i-lucide-plus', shortcut: 'c', onSelect: () => { createOpen.value = true } },
    mine.value
      ? { id: 'projects-all', label: 'Show all projects', icon: 'i-lucide-boxes', onSelect: () => { mine.value = false } }
      : { id: 'projects-mine', label: 'Show my projects', icon: 'i-lucide-user-round', onSelect: () => { mine.value = true } }
  ]
}))
</script>

<template>
  <UDashboardPanel id="projects">
    <template #header>
      <UDashboardNavbar title="Projects">
        <template #right>
          <div
            role="group"
            aria-label="Show"
            class="flex items-center gap-0.5"
          >
            <UButton
              label="All projects"
              size="xs"
              color="neutral"
              :variant="mine ? 'ghost' : 'soft'"
              :aria-pressed="!mine"
              @click="mine = false"
            />
            <UButton
              label="My projects"
              size="xs"
              color="neutral"
              :variant="mine ? 'soft' : 'ghost'"
              :aria-pressed="mine"
              @click="mine = true"
            />
          </div>
          <UButton
            icon="i-lucide-plus"
            label="New project"
            size="sm"
            @click="createOpen = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="isPending"
        class="space-y-2 p-4"
      >
        <USkeleton
          v-for="i in 3"
          :key="i"
          class="h-11 w-full"
        />
      </div>

      <UEmpty
        v-else-if="sorted.length === 0 && mine && (projects?.length ?? 0) > 0"
        icon="i-lucide-user-round"
        title="You're not on any project"
        description="Projects you lead or are a member of show here."
        :actions="[{ label: 'Show all projects', color: 'neutral', variant: 'outline', onClick: () => { mine = false } }]"
        class="m-auto"
      />

      <UEmpty
        v-else-if="sorted.length === 0"
        icon="i-lucide-boxes"
        title="No projects yet"
        description="Projects group issues from any team toward one goal, with a lead, a target date and progress."
        :actions="[{ label: 'Create project', icon: 'i-lucide-plus', onClick: () => { createOpen = true } }]"
        class="m-auto"
      />

      <div
        v-else
        role="table"
        aria-label="Projects"
        class="-mx-4 -my-4 sm:-mx-6 sm:-my-6"
      >
        <div
          role="row"
          class="flex h-9 items-center gap-3 border-b border-default px-6 text-mini text-dimmed"
        >
          <span
            role="columnheader"
            class="flex-1"
          >Name</span>
          <span
            role="columnheader"
            class="hidden w-28 md:block"
          >Lead</span>
          <span
            role="columnheader"
            class="hidden w-20 lg:block"
          >Members</span>
          <span
            role="columnheader"
            class="hidden w-28 sm:block"
          >Target date</span>
          <span
            role="columnheader"
            class="hidden w-24 sm:block"
          >Health</span>
          <span
            role="columnheader"
            class="w-28"
          >Progress</span>
        </div>
        <NuxtLink
          v-for="project in sorted"
          :key="project.id"
          role="row"
          :to="`/${slug}/project/${project.id}`"
          class="flex h-11 items-center gap-3 border-b border-muted px-6 text-small transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-elevated/60"
        >
          <span
            role="cell"
            class="flex min-w-0 flex-1 items-center gap-2"
          >
            <span :title="statusLabel(project.status)">
              <ProjectStatusIcon :status="project.status" />
            </span>
            <span class="truncate font-medium text-highlighted">{{ project.name }}</span>
          </span>
          <span
            role="cell"
            class="hidden w-28 items-center gap-1.5 truncate text-muted md:flex"
          >
            <template v-if="leadMember(project.leadId)">
              <IssueAssigneeAvatar :member="leadMember(project.leadId)" />
              <span class="truncate">{{ leadName(project.leadId) }}</span>
            </template>
          </span>
          <span
            role="cell"
            class="hidden w-20 items-center gap-1 text-mini text-muted lg:flex"
            :title="membersOf(project.memberIds).map(m => m.name).join(', ')"
          >
            <span class="flex -space-x-1">
              <IssueAssigneeAvatar
                v-for="member in membersOf(project.memberIds).slice(0, MEMBERS_SHOWN)"
                :key="member.id"
                :member="member"
                class="ring-1 ring-default"
              />
            </span>
            <span v-if="membersOf(project.memberIds).length > MEMBERS_SHOWN">+{{ membersOf(project.memberIds).length - MEMBERS_SHOWN }}</span>
          </span>
          <span
            role="cell"
            class="hidden w-28 text-muted sm:block"
          >{{ project.targetDate ? formatDate(project.targetDate) : '' }}</span>
          <span
            role="cell"
            class="hidden w-24 sm:block"
          >
            <ProjectHealthBadge
              :health="project.health"
              :focusable="false"
            />
          </span>
          <span
            role="cell"
            class="w-28"
          >
            <ProjectProgress
              :progress="project.progress"
              :focusable="false"
            />
          </span>
        </NuxtLink>
      </div>

      <ProjectCreateModal
        v-model:open="createOpen"
        @created="id => navigateTo(`/${slug}/project/${id}`)"
      />
    </template>
  </UDashboardPanel>
</template>
