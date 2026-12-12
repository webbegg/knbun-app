<script setup lang="ts">
import { canDeleteLabels, LABEL_COLORS, labelNameSchema } from '#layers/labels/shared/labels'
import type { LabelSummary } from '#layers/labels/shared/labels'

defineOptions({ name: 'LabelsSettingsPage' })

/** The workspace's labels. Anyone adds, renames and recolors them; owners and admins delete them. */
const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { query, create, update, remove } = useLabels(slug)
const { data: labels, isPending } = query

const canDelete = computed(() => shell.value !== undefined && canDeleteLabels(shell.value.role))

const errorOf = (cause: unknown) => (cause as { data?: { statusMessage?: string } }).data?.statusMessage

// New label: an inline row, opened by the button or the palette's "Create label" (?new=1).
const draft = reactive({ open: false, name: '', color: LABEL_COLORS[0] as string })
function startCreate() {
  // A color no label has yet, when there is one.
  const used = new Set(labels.value?.map(l => l.color))
  Object.assign(draft, { open: true, name: '', color: LABEL_COLORS.find(c => !used.has(c)) ?? LABEL_COLORS[0] })
}
const route = useRoute()
watch(() => route.query.new, (value) => {
  if (value) {
    startCreate()
    navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
  }
}, { immediate: true })

async function submitDraft() {
  if (!labelNameSchema.safeParse(draft.name).success) {
    return
  }
  try {
    await create.mutateAsync({ name: draft.name, color: draft.color })
    draft.open = false
  } catch (cause) {
    toast.add({ title: 'Could not create the label', description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

// Renaming: one row at a time.
const renaming = reactive({ id: null as string | null, name: '' })
function startRename(label: LabelSummary) {
  Object.assign(renaming, { id: label.id, name: label.name })
}
async function submitRename(label: LabelSummary) {
  // Enter submits, then the input's blur would submit again.
  if (renaming.id !== label.id) {
    return
  }
  const name = renaming.name.trim()
  renaming.id = null
  if (!name || name === label.name) {
    return
  }
  await save(label, { name })
}

async function save(label: LabelSummary, patch: { name?: string, color?: string }) {
  try {
    await update.mutateAsync({ id: label.id, patch })
  } catch (cause) {
    toast.add({ title: `Could not change ${label.name}`, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

const deleting = ref<LabelSummary | null>(null)
async function confirmDelete() {
  const label = deleting.value
  if (!label) {
    return
  }
  try {
    await remove.mutateAsync(label.id)
    toast.add({ title: `Deleted ${label.name}`, icon: 'i-lucide-trash-2' })
  } catch (cause) {
    toast.add({ title: `Could not delete ${label.name}`, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    deleting.value = null
  }
}

const issueCount = (n: number) => `${n} ${n === 1 ? 'issue' : 'issues'}`
</script>

<template>
  <UDashboardPanel id="labels">
    <template #header>
      <UDashboardNavbar title="Labels">
        <template #right>
          <UButton
            icon="i-lucide-plus"
            label="New label"
            size="sm"
            :disabled="draft.open"
            @click="startCreate"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-2xl space-y-3 py-8">
        <h2 class="text-xs font-medium text-muted">
          Workspace labels{{ labels ? ` · ${labels.length}` : '' }}
        </h2>
        <p class="text-small text-muted">
          Any team's issues can use these. Add them to an issue with <UKbd value="l" />.
        </p>

        <div
          v-if="isPending"
          class="space-y-2"
        >
          <USkeleton
            v-for="i in 3"
            :key="i"
            class="h-11 w-full"
          />
        </div>

        <ul
          v-else
          class="divide-y divide-default rounded-md border border-default"
          aria-label="Labels"
        >
          <li
            v-if="draft.open"
            class="flex items-center gap-2 px-3 py-2"
          >
            <LabelColorPicker
              :color="draft.color"
              label="Color of the new label"
              @select="draft.color = $event"
            />
            <form
              class="flex flex-1 items-center gap-2"
              @submit.prevent="submitDraft"
            >
              <UInput
                v-model="draft.name"
                autofocus
                placeholder="Label name"
                aria-label="Label name"
                maxlength="40"
                size="sm"
                class="flex-1"
                @keydown.esc.stop="draft.open = false"
              />
              <UButton
                label="Cancel"
                color="neutral"
                variant="ghost"
                size="sm"
                @click="draft.open = false"
              />
              <UButton
                type="submit"
                label="Create label"
                size="sm"
                :disabled="!draft.name.trim()"
                :loading="create.isLoading.value"
              />
            </form>
          </li>

          <li
            v-for="label in labels"
            :key="label.id"
            class="group flex h-11 items-center gap-2 px-3"
          >
            <LabelColorPicker
              :color="label.color"
              :label="`Color of ${label.name}`"
              @select="save(label, { color: $event })"
            />
            <form
              v-if="renaming.id === label.id"
              class="flex-1"
              @submit.prevent="submitRename(label)"
            >
              <UInput
                v-model="renaming.name"
                autofocus
                maxlength="40"
                size="sm"
                :aria-label="`New name for ${label.name}`"
                class="w-full"
                @blur="submitRename(label)"
                @keydown.esc.stop="renaming.id = null"
              />
            </form>
            <button
              v-else
              type="button"
              class="min-w-0 flex-1 truncate text-start text-highlighted"
              :aria-label="`Rename ${label.name}`"
              @click="startRename(label)"
            >
              {{ label.name }}
            </button>
            <span class="text-mini text-dimmed tabular-nums">{{ issueCount(label.issueCount) }}</span>
            <UButton
              v-if="canDelete"
              icon="i-lucide-trash-2"
              color="neutral"
              variant="ghost"
              size="xs"
              class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              :aria-label="`Delete ${label.name}`"
              @click="deleting = label"
            />
          </li>

          <li
            v-if="!draft.open && labels?.length === 0"
            class="flex flex-col items-center gap-2 px-4 py-10 text-center"
          >
            <UIcon
              name="i-lucide-tags"
              class="size-6 text-dimmed"
            />
            <p class="text-muted">
              No labels yet. Labels like Bug or Feature help sort issues across teams.
            </p>
          </li>
        </ul>
      </div>

      <UModal
        :open="deleting !== null"
        :title="`Delete ${deleting?.name ?? 'label'}?`"
        :description="deleting?.issueCount ? `It comes off ${issueCount(deleting.issueCount)}. This can't be undone.` : 'No issue uses it. This can\'t be undone.'"
        @update:open="value => !value && (deleting = null)"
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              label="Cancel"
              color="neutral"
              variant="ghost"
              @click="deleting = null"
            />
            <UButton
              label="Delete label"
              color="error"
              :loading="remove.isLoading.value"
              @click="confirmDelete"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
