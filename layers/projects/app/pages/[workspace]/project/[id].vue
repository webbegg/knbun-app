<script setup lang="ts">
import { canDeleteProjects, issuesProgress, PROJECT_DESCRIPTION_MAX } from '#layers/projects/shared/projects'
import type { UpdateProjectInput } from '#layers/projects/shared/projects'
import type { Issue } from '#layers/issues/shared/types'

defineOptions({ name: 'ProjectPage' })

/** One project: its name, summary, status, lead, target date, progress, milestones, updates and issues. */
const route = useRoute()
const { slug, data: shell } = useCurrentWorkspace()
const id = computed(() => String(route.params.id ?? ''))
// isPending: only before the first data. isLoading is true on every refetch (e.g. live updates).
const { data: project, error, isPending } = useProjectQuery(slug, id)
const { data: projectIssues, isPending: issuesPending } = useProjectIssuesQuery(slug, id)
const { update, remove } = useProjectMutations(slug)
const toast = useToast()

useHead({ title: () => project.value?.name ?? 'Project' })

const errorOf = (cause: unknown) => (cause as { data?: { statusMessage?: string } }).data?.statusMessage

async function save(patch: UpdateProjectInput) {
  if (!project.value) {
    return
  }
  try {
    await update.mutateAsync({ id: project.value.id, patch })
  } catch (cause) {
    toast.add({ title: `Could not change ${project.value.name}`, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

// The summary saves itself when focus leaves, like an issue's description.
const description = ref('')
watch(() => project.value?.description, (value) => {
  description.value = value ?? ''
}, { immediate: true })
function saveDescription() {
  const value = description.value.trim()
  if (project.value && value !== project.value.description.trim() && value.length <= PROJECT_DESCRIPTION_MAX) {
    void save({ description: value })
  }
}

// Issues moved out of the project here (or elsewhere in this tab) leave at once.
const issues = computed(() => (projectIssues.value ?? []).filter(issue => issue.projectId === id.value && issue.deletedAt === null))
const byTeam = (list: readonly Issue[]) => (shell.value?.teams ?? [])
  .map(team => ({ team, issues: list.filter(issue => issue.teamId === team.id) }))
  .filter(group => group.issues.length > 0)
const milestones = computed(() => (shell.value?.milestones ?? []).filter(m => m.projectId === id.value))
/**
 * By milestone (in order), then those in none, each by team. Without milestones, one
 * section with no heading. Milestones with no issues of the viewer's teams are left out.
 */
const sections = computed(() => {
  if (milestones.value.length === 0) {
    return [{ id: 'all', milestone: null, title: null, groups: byTeam(issues.value), count: issues.value.length }]
  }
  const known = new Set(milestones.value.map(m => m.id))
  return [
    ...milestones.value.map(m => ({ id: m.id, milestone: m, title: m.name, list: issues.value.filter(i => i.milestoneId === m.id) })),
    // A milestone deleted meanwhile counts as none.
    { id: 'none', milestone: null, title: 'No milestone', list: issues.value.filter(i => !i.milestoneId || !known.has(i.milestoneId)) }
  ]
    .filter(section => section.list.length > 0)
    .map(({ list, ...section }) => ({ ...section, groups: byTeam(list), count: list.length }))
})

const stateType = computed(() => new Map((shell.value?.teams ?? []).flatMap(team => team.states.map(s => [s.id, s.type] as const))))
// From the issues on screen, so it follows status changes made here at once.
const progress = computed(() => projectIssues.value ? issuesProgress(issues.value, stateType.value) : project.value?.progress)

const openIssue = (issue: Issue) => navigateTo(`/${slug.value}/issue/${issue.identifier}`)

const canDelete = computed(() => shell.value !== undefined && canDeleteProjects(shell.value.role))
const confirmingDelete = ref(false)
// What other layers lose with it (e.g. its documents), asked when the confirmation opens.
// The delete button waits for them, so nobody confirms without reading what goes.
const deleteWarnings = ref<string[]>([])
const warningsLoading = ref(false)
let warningsAsked = 0
watch(confirmingDelete, async (open) => {
  deleteWarnings.value = []
  const asked = ++warningsAsked
  if (open && project.value) {
    warningsLoading.value = true
    const said = await projectDeleteWarnings(slug.value, project.value.id)
    // An answer for an earlier opening is dropped.
    if (asked === warningsAsked) {
      deleteWarnings.value = said
      warningsLoading.value = false
    }
  } else {
    warningsLoading.value = false
  }
})
const deleteDescription = computed(() =>
  ['Its issues stay, but they will no longer be in a project.', ...deleteWarnings.value, 'This can\'t be undone.'].join(' '))
/** Sections other layers add (e.g. Documents). */
const extraSections = projectSections()
async function confirmDelete() {
  const current = project.value
  if (!current) {
    return
  }
  try {
    await remove.mutateAsync(current.id)
    toast.add({ title: `Deleted ${current.name}`, icon: 'i-lucide-trash-2' })
    await navigateTo(`/${slug.value}/projects`)
  } catch (cause) {
    toast.add({ title: `Could not delete ${current.name}`, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    confirmingDelete.value = false
  }
}

const updatesSection = ref<{ startComposing: () => void } | null>(null)
const milestonesSection = ref<{ startAdding: () => void } | null>(null)
const membersPicker = ref<{ openPicker: () => void } | null>(null)

registerCommands('projects:detail', () => ({
  id: 'project',
  label: 'Project',
  order: 4,
  items: project.value
    ? [
        { id: 'project-update', label: 'Write project update', icon: 'i-lucide-pen-line', onSelect: () => updatesSection.value?.startComposing() },
        { id: 'project-milestone', label: 'Add milestone', icon: 'i-lucide-milestone', onSelect: () => milestonesSection.value?.startAdding() },
        // After the palette closes, so its focus handling doesn't close the picker again.
        { id: 'project-members', label: 'Add or remove project members', icon: 'i-lucide-users-round', onSelect: () => setTimeout(() => membersPicker.value?.openPicker(), 0) },
        ...canDelete.value
          ? [{ id: 'project-delete', label: `Delete ${project.value.name}…`, icon: 'i-lucide-trash-2', onSelect: () => { confirmingDelete.value = true } }]
          : []
      ]
    : []
}))
</script>

<template>
  <UDashboardPanel id="project">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <span class="flex items-center gap-1.5 text-small">
            <NuxtLink
              :to="`/${slug}/projects`"
              class="text-muted hover:text-highlighted"
            >Projects</NuxtLink>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 text-dimmed"
            />
            <span class="truncate text-highlighted">{{ project?.name }}</span>
          </span>
        </template>
        <template #right>
          <UButton
            v-if="canDelete && project"
            icon="i-lucide-trash-2"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Delete project"
            @click="confirmingDelete = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p
        v-if="error"
        class="py-12 text-center text-muted"
      >
        Project not found.
      </p>
      <div
        v-else-if="isPending || !project"
        class="mx-auto w-full max-w-3xl space-y-3 py-8"
      >
        <USkeleton class="h-8 w-1/2" />
        <USkeleton class="h-20 w-full" />
      </div>
      <div
        v-else
        class="-mx-4 -my-4 sm:-mx-6 sm:-my-6"
      >
        <div class="mx-auto w-full max-w-3xl space-y-4 px-6 py-8">
          <div class="flex items-center gap-2">
            <ProjectStatusIcon :status="project.status" />
            <IssueTitleField
              :title="project.name"
              label="Project name"
              :maxlength="80"
              class="flex-1"
              @save="save({ name: $event })"
            />
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <ProjectPropertyControls
              :status="project.status"
              :lead-id="project.leadId"
              :target-date="project.targetDate"
              @update:status="save({ status: $event })"
              @update:lead-id="save({ leadId: $event })"
              @update:target-date="save({ targetDate: $event })"
            />
            <ProjectRepoUrl
              :repo-url="project.repoUrl"
              @update:repo-url="save({ repoUrl: $event })"
            />
            <ProjectMembers
              ref="membersPicker"
              :project-id="project.id"
              :member-ids="project.memberIds"
            />
          </div>
          <IssueMarkdownEditor
            v-model="description"
            placeholder="Add a summary or a plan…"
            class="min-h-16"
            @blur="saveDescription"
          />
          <div class="flex items-center gap-3 border-t border-default pt-4">
            <h2 class="text-small font-medium text-highlighted">
              Progress
            </h2>
            <ProjectProgress
              :progress="progress ?? project.progress"
              with-counts
            />
          </div>
          <ProjectMilestones
            ref="milestonesSection"
            :project-id="project.id"
            :issues="issues"
            :state-type="stateType"
            class="border-t border-default pt-4"
          />
          <ProjectUpdates
            ref="updatesSection"
            :project="project"
            class="border-t border-default pt-4"
          />
          <component
            :is="section.component"
            v-for="section in extraSections"
            :key="section.id"
            :project-id="project.id"
            class="border-t border-default pt-4"
          />
        </div>

        <div
          v-if="issuesPending"
          class="space-y-2 px-6"
        >
          <USkeleton
            v-for="i in 3"
            :key="i"
            class="h-11 w-full"
          />
        </div>
        <p
          v-else-if="issues.length === 0"
          class="px-6 pb-8 text-center text-small text-muted"
        >
          No issues of your teams are in this project yet. Add one from any issue with <UKbd value="shift" /> <UKbd value="p" />.
        </p>
        <section
          v-for="section in sections"
          :key="section.id"
          :aria-label="section.title ? `${section.title} issues` : undefined"
        >
          <h3
            v-if="section.title"
            class="flex h-10 items-center gap-2 border-b border-default px-6 text-small font-medium text-highlighted"
          >
            <UIcon
              :name="section.milestone ? 'i-lucide-milestone' : 'i-lucide-circle-dashed'"
              class="size-4 text-muted"
            />
            {{ section.title }}
            <span class="text-muted">{{ section.count }}</span>
          </h3>
          <ProjectTeamIssues
            v-for="group in section.groups"
            :key="group.team.id"
            :team="group.team"
            :issues="group.issues"
            @open="openIssue"
          />
        </section>
      </div>

      <UModal
        v-model:open="confirmingDelete"
        :title="`Delete ${project?.name}?`"
        :description="deleteDescription"
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              label="Cancel"
              @click="confirmingDelete = false"
            />
            <UButton
              color="error"
              label="Delete project"
              :loading="remove.isLoading.value || warningsLoading"
              @click="confirmDelete"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
