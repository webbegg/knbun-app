<script setup lang="ts">
import type { IssueComment } from '#layers/issues/shared/types'

// One comment card. Its author can edit it in place or delete it.
const props = defineProps<{ comment: IssueComment }>()
const emit = defineEmits<{ edit: [body: string], delete: [] }>()

const { memberById } = useIssueContext()
const { user } = useUserSession()

const author = computed(() => memberById.value.get(props.comment.authorId))
const isDraft = computed(() => props.comment.id.startsWith('draft-'))
const canChange = computed(() => !isDraft.value && props.comment.authorId === user.value?.id)

const editing = ref(false)
const draft = ref('')

function startEdit() {
  draft.value = props.comment.body
  editing.value = true
}

function saveEdit() {
  const body = draft.value.trim()
  if (body && body !== props.comment.body) {
    emit('edit', body)
  }
  editing.value = false
}

const actions = computed(() => [[
  { label: 'Edit', icon: 'i-lucide-pencil', onSelect: startEdit },
  { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => emit('delete') }
]])
</script>

<template>
  <article
    class="rounded-lg border border-default bg-elevated/40 px-3 py-2"
    :class="{ 'opacity-60': isDraft }"
  >
    <header class="flex items-center gap-2">
      <IssueAssigneeAvatar :member="author" />
      <span class="text-small font-medium text-highlighted">{{ author?.name ?? 'Former member' }}</span>
      <span class="text-mini text-dimmed">
        {{ formatRelativeTime(comment.createdAt) }}<template v-if="comment.updatedAt - comment.createdAt > 1000"> · edited</template>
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
          aria-label="Comment actions"
          class="ms-auto"
        />
      </UDropdownMenu>
    </header>

    <form
      v-if="editing"
      class="pt-1"
      @submit.prevent="saveEdit"
      @keydown.meta.enter.prevent="saveEdit"
      @keydown.ctrl.enter.prevent="saveEdit"
    >
      <IssueMarkdownEditor
        v-model="draft"
        autofocus
      />
      <div class="flex justify-end gap-2 pt-1">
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
      :key="comment.body"
      :model-value="comment.body"
      :editable="false"
      class="pt-1"
    />
  </article>
</template>
