<script setup lang="ts">
import { PROJECT_UPDATE_MAX } from '#layers/projects/shared/projects'
import type { EditProjectUpdateInput, ProjectHealth, ProjectSummary, ProjectUpdate } from '#layers/projects/shared/projects'

// A project's updates: a composer (health + markdown) and the posts, newest first.
const props = defineProps<{ project: ProjectSummary }>()

const { slug } = useCurrentWorkspace()
const { data: updates, isPending } = useProjectUpdatesQuery(slug, () => props.project.id)
const { post, edit, remove } = useProjectUpdateMutations(slug, () => props.project.id)
const toast = useToast()

const errorOf = (cause: unknown) => (cause as { data?: { statusMessage?: string } }).data?.statusMessage
const fail = (title: string, cause: unknown) =>
  toast.add({ title, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })

const composing = ref(false)
const body = ref('')
// A new update starts from the current health, since most say "still on track".
const health = ref<ProjectHealth>(props.project.health ?? 'on_track')
// Remounts the editor after posting, so it clears.
const composerKey = ref(0)
const tooLong = computed(() => body.value.trim().length > PROJECT_UPDATE_MAX)
const canSubmit = computed(() => body.value.trim().length > 0 && !tooLong.value && !post.isLoading.value)

function startComposing() {
  health.value = props.project.health ?? 'on_track'
  composing.value = true
}

async function submit() {
  if (!canSubmit.value) {
    return
  }
  try {
    await post.mutateAsync({ health: health.value, body: body.value.trim() })
    body.value = ''
    composerKey.value++
    composing.value = false
  } catch (cause) {
    fail('Could not post the update', cause)
  }
}

async function saveEdit(update: ProjectUpdate, patch: EditProjectUpdateInput) {
  try {
    await edit.mutateAsync({ id: update.id, patch })
  } catch (cause) {
    fail('Could not change the update', cause)
  }
}

async function deleteUpdate(update: ProjectUpdate) {
  try {
    await remove.mutateAsync(update.id)
    toast.add({ title: 'Update deleted', icon: 'i-lucide-trash-2' })
  } catch (cause) {
    fail('Could not delete the update', cause)
  }
}

defineExpose({ startComposing })
</script>

<template>
  <section
    class="space-y-3"
    aria-label="Updates"
  >
    <div class="flex items-center gap-3">
      <h2 class="text-small font-medium text-highlighted">
        Updates
      </h2>
      <ProjectHealthBadge :health="project.health" />
      <UButton
        v-if="!composing"
        label="Write update"
        icon="i-lucide-pen-line"
        color="neutral"
        variant="ghost"
        size="xs"
        class="ms-auto"
        @click="startComposing"
      />
    </div>

    <form
      v-if="composing"
      class="space-y-2 rounded-lg border border-default p-3"
      aria-label="New update"
      @submit.prevent="submit"
      @keydown.meta.enter.prevent="submit"
      @keydown.ctrl.enter.prevent="submit"
      @keydown.esc.stop="composing = false"
    >
      <ProjectHealthSelect v-model="health" />
      <IssueMarkdownEditor
        :key="composerKey"
        v-model="body"
        placeholder="What changed, what's next, what's in the way…"
        class="min-h-16"
        autofocus
      />
      <div class="flex items-center justify-end gap-2">
        <span
          v-if="tooLong"
          class="text-mini text-error"
        >Updates are limited to {{ PROJECT_UPDATE_MAX.toLocaleString('en-US') }} characters</span>
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="composing = false"
        />
        <UButton
          type="submit"
          label="Post update"
          size="xs"
          :loading="post.isLoading.value"
          :disabled="!canSubmit"
        />
      </div>
    </form>

    <div
      v-if="isPending"
      class="space-y-2"
    >
      <USkeleton class="h-16 w-full" />
    </div>
    <p
      v-else-if="!updates?.length && !composing"
      class="text-small text-muted"
    >
      No updates yet. Post one to tell everyone how it's going.
    </p>
    <ProjectUpdateCard
      v-for="update in updates"
      :key="update.id"
      :update="update"
      @edit="saveEdit(update, $event)"
      @delete="deleteUpdate(update)"
    />
  </section>
</template>
