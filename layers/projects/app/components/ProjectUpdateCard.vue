<script setup lang="ts">
import { PROJECT_UPDATE_MAX } from '#layers/projects/shared/projects'
import type { EditProjectUpdateInput, ProjectHealth, ProjectUpdate } from '#layers/projects/shared/projects'

// One project update. Its author can edit the health and text in place, or delete it.
const props = defineProps<{ update: ProjectUpdate }>()
const emit = defineEmits<{ edit: [patch: EditProjectUpdateInput], delete: [] }>()

const { data: shell } = useCurrentWorkspace()
const { user } = useUserSession()

const author = computed(() => shell.value?.members.find(m => m.id === props.update.authorId))
const canChange = computed(() => props.update.authorId !== null && props.update.authorId === user.value?.id)

const editing = ref(false)
const draft = ref('')
const draftHealth = ref<ProjectHealth>('on_track')

function startEdit() {
  draft.value = props.update.body
  draftHealth.value = props.update.health
  editing.value = true
}

function saveEdit() {
  const body = draft.value.trim()
  if (!body || body.length > PROJECT_UPDATE_MAX) {
    return
  }
  const patch: EditProjectUpdateInput = {
    ...body !== props.update.body && { body },
    ...draftHealth.value !== props.update.health && { health: draftHealth.value }
  }
  if (patch.body !== undefined || patch.health !== undefined) {
    emit('edit', patch)
  }
  editing.value = false
}

const actions = computed(() => [[
  { label: 'Edit', icon: 'i-lucide-pencil', onSelect: startEdit },
  { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => emit('delete') }
]])
</script>

<template>
  <article class="rounded-lg border border-default bg-elevated/40 px-4 py-3">
    <header class="flex items-center gap-2">
      <ProjectHealthBadge :health="update.health" />
      <span class="text-dimmed">·</span>
      <IssueAssigneeAvatar :member="author" />
      <span class="text-small font-medium text-highlighted">{{ author?.name ?? 'Former member' }}</span>
      <span class="text-mini text-dimmed">
        {{ formatRelativeTime(update.createdAt) }}<template v-if="update.editedAt"> · edited</template>
      </span>
      <UDropdownMenu
        v-if="canChange && !editing"
        :items="actions"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="xs"
          square
          aria-label="Update actions"
          class="ms-auto"
        />
      </UDropdownMenu>
    </header>

    <form
      v-if="editing"
      class="space-y-2 pt-2"
      @submit.prevent="saveEdit"
      @keydown.meta.enter.prevent="saveEdit"
      @keydown.ctrl.enter.prevent="saveEdit"
    >
      <ProjectHealthSelect v-model="draftHealth" />
      <IssueMarkdownEditor
        v-model="draft"
        autofocus
      />
      <div class="flex justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="editing = false"
        />
        <UButton
          type="submit"
          label="Save"
          size="xs"
        />
      </div>
    </form>
    <IssueMarkdownEditor
      v-else
      :key="update.body"
      :model-value="update.body"
      :editable="false"
      class="pt-1"
    />
  </article>
</template>
