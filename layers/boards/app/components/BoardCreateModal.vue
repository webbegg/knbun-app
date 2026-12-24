<script setup lang="ts">
import { BOARD_TITLE_MAX } from '#layers/boards/shared/domain'

// New board: a title, for the workspace or one of its projects (fixed once created).
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ projectId?: string | null }>()
const emit = defineEmits<{ created: [id: string] }>()

const { slug, data: shell } = useCurrentWorkspace()
const { create } = useBoardMutations(slug)
const toast = useToast()

const NO_PROJECT = 'none'
const title = ref('')
const project = ref<string>(NO_PROJECT)
watch(open, (isOpen) => {
  if (isOpen) {
    title.value = ''
    project.value = props.projectId ?? NO_PROJECT
  }
})

const projects = computed(() => [
  { label: 'Workspace (no project)', value: NO_PROJECT, icon: 'i-lucide-layout-dashboard' },
  ...(shell.value?.projects ?? []).map(p => ({ label: p.name, value: p.id, icon: 'i-lucide-box' }))
])
const canSubmit = computed(() => title.value.trim().length > 0 && !create.isLoading.value)

async function submit() {
  if (!canSubmit.value) {
    return
  }
  try {
    const board = await create.mutateAsync({
      title: title.value,
      ...project.value !== NO_PROJECT ? { projectId: project.value } : {}
    })
    open.value = false
    emit('created', board.id)
  } catch (cause) {
    const message = (cause as { data?: { statusMessage?: string } }).data?.statusMessage
    toast.add({ title: 'Could not create the board', description: message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="New board"
  >
    <template #body>
      <form
        class="space-y-3"
        @submit.prevent="submit"
      >
        <UInput
          v-model="title"
          autofocus
          placeholder="Title"
          aria-label="Title"
          :maxlength="BOARD_TITLE_MAX"
          class="w-full"
        />
        <USelect
          v-model="project"
          :items="projects"
          aria-label="Project"
          class="w-64"
        />
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="open = false"
          />
          <UButton
            type="submit"
            label="Create board"
            :disabled="!canSubmit"
            :loading="create.isLoading.value"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
