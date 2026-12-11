<script setup lang="ts">
import { PROJECT_DESCRIPTION_MAX, projectNameSchema } from '#layers/projects/shared/projects'
import type { ProjectStatus } from '#layers/workspace/shared/domain'

// New project: name, summary and the status / lead / target date chips. ⌘/Ctrl Enter submits.
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ created: [id: string] }>()

const { slug } = useCurrentWorkspace()
const { create } = useProjectMutations(slug)
const toast = useToast()

const blank = () => ({ name: '', description: '', status: 'planned' as ProjectStatus, leadId: null as string | null, targetDate: null as string | null })
const form = reactive(blank())
watch(open, (isOpen) => {
  if (isOpen) {
    Object.assign(form, blank())
  }
})

const canSubmit = computed(() => projectNameSchema.safeParse(form.name).success && !create.isLoading.value)

async function submit() {
  if (!canSubmit.value) {
    return
  }
  try {
    const project = await create.mutateAsync({ ...form })
    open.value = false
    toast.add({ title: `Created ${project.name}`, icon: 'i-lucide-boxes' })
    emit('created', project.id)
  } catch (cause) {
    const message = (cause as { data?: { statusMessage?: string } }).data?.statusMessage
    toast.add({ title: 'Could not create the project', description: message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

defineShortcuts({ meta_enter: { usingInput: true, handler: submit } })
</script>

<template>
  <UModal
    v-model:open="open"
    title="New project"
    :ui="{ content: 'max-w-2xl top-[12%] translate-y-0 sm:top-[12%]', header: 'hidden', body: 'p-0 sm:p-0' }"
  >
    <template #body>
      <form
        class="flex flex-col"
        @submit.prevent="submit"
      >
        <div class="flex items-center gap-2 px-4 pt-3 text-mini text-muted">
          <UIcon
            name="i-lucide-boxes"
            class="size-3.5"
          />
          New project
        </div>
        <UInput
          v-model="form.name"
          autofocus
          variant="none"
          placeholder="Project name"
          aria-label="Project name"
          maxlength="80"
          :ui="{ base: 'px-4 pt-3 text-lg font-semibold' }"
        />
        <UTextarea
          v-model="form.description"
          variant="none"
          placeholder="Add a short summary…"
          aria-label="Summary"
          :maxlength="PROJECT_DESCRIPTION_MAX"
          autoresize
          :rows="3"
          :ui="{ base: 'px-4 text-small' }"
        />
        <ProjectPropertyControls
          v-model:status="form.status"
          v-model:lead-id="form.leadId"
          v-model:target-date="form.targetDate"
          class="px-4 pb-3"
        />
        <div class="flex items-center justify-end gap-2 border-t border-default px-4 py-3">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="open = false"
          />
          <UButton
            type="submit"
            label="Create project"
            :disabled="!canSubmit"
            :loading="create.isLoading.value"
          >
            <template #trailing>
              <UKbd value="meta" />
              <UKbd value="enter" />
            </template>
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
