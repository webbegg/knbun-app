<script setup lang="ts">
import { issuesProgress, MILESTONES_PER_PROJECT_MAX } from '#layers/projects/shared/projects'
import type { UpdateMilestoneInput } from '#layers/projects/shared/projects'
import type { Issue } from '#layers/issues/shared/types'
import type { Milestone } from '#layers/workspace/shared/types'

// A project's milestones: each with its target date and progress, added, renamed, dated
// and deleted in place. Their issues are listed by milestone further down the page.
const props = defineProps<{
  projectId: string
  /** The project's issues on screen, for each milestone's progress. */
  issues: readonly Issue[]
  /** Status id → kind. */
  stateType: ReadonlyMap<string, string>
}>()

const { slug, data: shell } = useCurrentWorkspace()
const { create, update, remove } = useMilestoneMutations(slug, () => props.projectId)
const toast = useToast()

const milestones = computed(() => (shell.value?.milestones ?? []).filter(m => m.projectId === props.projectId))
const progressOf = (milestone: Milestone) => issuesProgress(props.issues.filter(i => i.milestoneId === milestone.id), props.stateType)
const full = computed(() => milestones.value.length >= MILESTONES_PER_PROJECT_MAX)

const errorOf = (cause: unknown) => (cause as { data?: { statusMessage?: string } }).data?.statusMessage
const fail = (title: string, cause: unknown) =>
  toast.add({ title, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })

const formatDate = (day: string) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))

// Adding: a name and an optional date.
const adding = ref(false)
const newName = ref('')
const newDate = ref('')
const nameInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('nameInput')

async function startAdding() {
  adding.value = true
  await nextTick()
  nameInput.value?.inputRef?.focus()
}

function cancelAdding() {
  adding.value = false
  newName.value = ''
  newDate.value = ''
}

async function add() {
  const name = newName.value.trim()
  if (!name || create.isLoading.value) {
    return
  }
  try {
    await create.mutateAsync({ name, targetDate: newDate.value || null })
    newName.value = ''
    newDate.value = ''
    // Stay open: milestones are usually added a few at a time.
    nameInput.value?.inputRef?.focus()
  } catch (cause) {
    fail(`Could not add ${name}`, cause)
  }
}

async function save(milestone: Milestone, patch: UpdateMilestoneInput) {
  try {
    await update.mutateAsync({ id: milestone.id, patch })
  } catch (cause) {
    fail(`Could not change ${milestone.name}`, cause)
  }
}

// Renaming in place.
const renaming = ref<string | null>(null)
const draftName = ref('')
function startRenaming(milestone: Milestone) {
  renaming.value = milestone.id
  draftName.value = milestone.name
}
function finishRenaming(milestone: Milestone) {
  const name = draftName.value.trim()
  renaming.value = null
  if (name && name !== milestone.name) {
    void save(milestone, { name })
  }
}

const deleting = ref<Milestone | null>(null)
async function confirmDelete() {
  const milestone = deleting.value
  if (!milestone) {
    return
  }
  try {
    await remove.mutateAsync(milestone.id)
    toast.add({ title: `Deleted ${milestone.name}`, icon: 'i-lucide-trash-2' })
  } catch (cause) {
    fail(`Could not delete ${milestone.name}`, cause)
  } finally {
    deleting.value = null
  }
}

const actions = (milestone: Milestone) => [[
  { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => startRenaming(milestone) },
  { label: 'Delete…', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => { deleting.value = milestone } }
]]

defineExpose({ startAdding })
</script>

<template>
  <section aria-labelledby="project-milestones">
    <div class="flex items-center gap-2">
      <h2
        id="project-milestones"
        class="text-small font-medium text-highlighted"
      >
        Milestones
      </h2>
      <span
        v-if="milestones.length"
        class="text-mini text-muted"
      >{{ milestones.length }}</span>
      <UButton
        v-if="!adding && !full"
        class="ms-auto"
        icon="i-lucide-plus"
        label="Add milestone"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="startAdding"
      />
    </div>

    <ul
      v-if="milestones.length"
      class="mt-2 divide-y divide-default rounded-md border border-default"
    >
      <li
        v-for="milestone in milestones"
        :key="milestone.id"
        class="flex h-10 items-center gap-2 px-3"
      >
        <UIcon
          name="i-lucide-milestone"
          class="size-4 shrink-0 text-muted"
        />
        <UInput
          v-if="renaming === milestone.id"
          v-model="draftName"
          size="xs"
          class="flex-1"
          :maxlength="80"
          aria-label="Milestone name"
          autofocus
          @keydown.enter.prevent="finishRenaming(milestone)"
          @keydown.esc.stop.prevent="renaming = null"
          @blur="finishRenaming(milestone)"
        />
        <button
          v-else
          type="button"
          class="min-w-0 flex-1 truncate text-start text-small text-highlighted"
          @dblclick="startRenaming(milestone)"
        >
          {{ milestone.name }}
        </button>

        <UPopover :content="{ align: 'end' }">
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-calendar"
            :label="milestone.targetDate ? formatDate(milestone.targetDate) : 'No date'"
            :class="milestone.targetDate ? 'text-muted' : 'text-dimmed'"
            :aria-label="`Target date of ${milestone.name}`"
          />
          <template #content>
            <div class="flex items-center gap-2 p-2">
              <UInput
                type="date"
                size="sm"
                aria-label="Pick a target date"
                :model-value="milestone.targetDate ?? ''"
                @update:model-value="save(milestone, { targetDate: String($event) || null })"
              />
              <UButton
                v-if="milestone.targetDate"
                color="neutral"
                variant="ghost"
                size="sm"
                label="Clear"
                @click="save(milestone, { targetDate: null })"
              />
            </div>
          </template>
        </UPopover>

        <ProjectProgress
          :progress="progressOf(milestone)"
          with-counts
          class="w-24 justify-end"
        />
        <UDropdownMenu
          :items="actions(milestone)"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Actions for ${milestone.name}`"
          />
        </UDropdownMenu>
      </li>
    </ul>
    <p
      v-else-if="!adding"
      class="mt-1 text-small text-muted"
    >
      Split the project into stages, each with its own date and progress.
    </p>

    <form
      v-if="adding"
      class="mt-2 flex items-center gap-2"
      @submit.prevent="add"
    >
      <UInput
        ref="nameInput"
        v-model="newName"
        size="sm"
        class="flex-1"
        placeholder="Milestone name"
        :maxlength="80"
        aria-label="New milestone name"
        @keydown.esc.stop.prevent="cancelAdding"
      />
      <UInput
        v-model="newDate"
        type="date"
        size="sm"
        aria-label="New milestone target date"
      />
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        label="Cancel"
        @click="cancelAdding"
      />
      <UButton
        type="submit"
        size="sm"
        label="Add"
        :disabled="!newName.trim()"
        :loading="create.isLoading.value"
      />
    </form>

    <UModal
      :open="deleting !== null"
      :title="`Delete ${deleting?.name}?`"
      description="Its issues stay in the project, with no milestone."
      @update:open="!$event && (deleting = null)"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="deleting = null"
          />
          <UButton
            color="error"
            label="Delete milestone"
            :loading="remove.isLoading.value"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </section>
</template>
