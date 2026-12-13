<script setup lang="ts">
import { DOC_KINDS, DOC_TITLE_MAX } from '#layers/docs/shared/domain'
import type { DocKind } from '#layers/docs/shared/domain'

// New document: a title and a kind, for the workspace or a project, optionally under a parent.
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ projectId?: string | null, parentId?: string | null }>()
const emit = defineEmits<{ created: [id: string] }>()

const { slug } = useCurrentWorkspace()
const { create } = useDocMutations(slug)
const toast = useToast()

const title = ref('')
const kind = ref<DocKind>('note')
watch(open, (isOpen) => {
  if (isOpen) {
    title.value = ''
    kind.value = 'note'
  }
})

const kinds = DOC_KINDS.map(k => ({ label: k.label, value: k.value, icon: k.icon }))
const canSubmit = computed(() => title.value.trim().length > 0 && !create.isLoading.value)

async function submit() {
  if (!canSubmit.value) {
    return
  }
  try {
    const doc = await create.mutateAsync({
      title: title.value,
      kind: kind.value,
      ...props.projectId ? { projectId: props.projectId } : {},
      ...props.parentId ? { parentId: props.parentId } : {}
    })
    open.value = false
    emit('created', doc.id)
  } catch (cause) {
    const message = (cause as { data?: { statusMessage?: string } }).data?.statusMessage
    toast.add({ title: 'Could not create the document', description: message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="parentId ? 'New sub-document' : 'New document'"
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
          :maxlength="DOC_TITLE_MAX"
          class="w-full"
        />
        <USelect
          v-model="kind"
          :items="kinds"
          aria-label="Kind"
          class="w-48"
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
            label="Create document"
            :disabled="!canSubmit"
            :loading="create.isLoading.value"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
