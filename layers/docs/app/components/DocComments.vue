<script setup lang="ts">
import type { DocComment } from '#layers/docs/shared/domain'

/** A document's comments, oldest first, and a composer. Authors edit and delete their own. */
const props = defineProps<{ docId: string }>()
const { slug } = useCurrentWorkspace()
const { user } = useUserSession()
const { data: comments } = useDocCommentsQuery(slug, () => props.docId)
const { add, edit, remove } = useDocCommentMutations(slug, () => props.docId)
const toast = useToast()

const failed = (title: string) => (cause: unknown) => toast.add({
  title, description: (cause as { data?: { statusMessage?: string } }).data?.statusMessage, color: 'error', icon: 'i-lucide-circle-alert'
})

const draft = ref('')
async function submit() {
  const body = draft.value.trim()
  if (!body) {
    return
  }
  try {
    await add.mutateAsync({ body })
    draft.value = ''
  } catch (cause) {
    failed('Could not add the comment')(cause)
  }
}

const editingId = ref<string | null>(null)
const editDraft = ref('')
function startEdit(comment: DocComment) {
  editingId.value = comment.id
  editDraft.value = comment.body
}
function saveEdit(comment: DocComment) {
  const body = editDraft.value.trim()
  editingId.value = null
  if (body && body !== comment.body) {
    edit.mutateAsync({ id: comment.id, body }).catch(failed('Could not edit the comment'))
  }
}
const actions = (comment: DocComment) => [[
  { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => startEdit(comment) },
  { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => remove.mutateAsync(comment.id).catch(failed('Could not delete the comment')) }
]]
</script>

<template>
  <section
    aria-label="Comments"
    class="space-y-3"
  >
    <h2 class="text-small font-medium text-highlighted">
      Comments
    </h2>
    <article
      v-for="comment in comments"
      :key="comment.id"
      class="rounded-lg border border-default bg-elevated/40 px-3 py-2"
    >
      <header class="flex items-center gap-2">
        <IssueAssigneeAvatar :member="comment.author" />
        <span class="text-small font-medium text-highlighted">{{ comment.author?.name ?? 'Former member' }}</span>
        <span class="text-mini text-dimmed">
          {{ formatRelativeTime(comment.createdAt) }}<template v-if="comment.editedAt"> · edited</template>
        </span>
        <UDropdownMenu
          v-if="comment.author?.id === user?.id && editingId !== comment.id"
          :items="actions(comment)"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            square
            aria-label="Comment actions"
            class="ms-auto"
          />
        </UDropdownMenu>
      </header>
      <form
        v-if="editingId === comment.id"
        class="pt-1"
        @submit.prevent="saveEdit(comment)"
        @keydown.meta.enter.prevent="saveEdit(comment)"
        @keydown.ctrl.enter.prevent="saveEdit(comment)"
      >
        <IssueMarkdownEditor
          v-model="editDraft"
          autofocus
        />
        <div class="flex justify-end gap-2 pt-1">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="editingId = null"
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
        :key="comment.body"
        :model-value="comment.body"
        :editable="false"
        class="pt-1"
      />
    </article>
    <form
      class="rounded-lg border border-default px-3 py-2"
      @submit.prevent="submit"
      @keydown.meta.enter.prevent="submit"
      @keydown.ctrl.enter.prevent="submit"
    >
      <IssueMarkdownEditor
        v-model="draft"
        placeholder="Leave a comment…"
      />
      <div class="flex justify-end pt-1">
        <UButton
          type="submit"
          label="Comment"
          size="xs"
          :disabled="!draft.trim()"
          :loading="add.isLoading.value"
        />
      </div>
    </form>
  </section>
</template>
