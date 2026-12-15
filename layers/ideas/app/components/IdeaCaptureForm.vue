<script setup lang="ts">
import type { QueuedNote, QueueReference } from '#layers/ideas/app/utils/capture-queue'
import { NOTE_MAX, REFERENCES_MAX } from '#layers/ideas/shared/ideas'
import { focusAfterRemove } from '#layers/ideas/app/utils/link-focus'

/**
 * Writes an idea (M4 S7): a note and its links. Save puts it in the queue on this device and
 * sends it (⌘/Ctrl Enter too); the queue list below shows what is still waiting. Used by the
 * capture box on the desktop and by the phone page.
 */
const props = defineProps<{ large?: boolean }>()
const emit = defineEmits<{ saved: [result: { sent: boolean }] }>()

const { slug } = useCurrentWorkspace()
const queue = useIdeaQueue(slug)
const toast = useToast()

const note = ref('')
const references = ref<QueueReference[]>([])
const editing = ref<string | null>(null)
const error = ref<string | null>(null)
const saving = ref(false)

const canSave = computed(() => note.value.trim() !== '' && !saving.value)
const canAddLink = computed(() => references.value.length < REFERENCES_MAX)

function reset() {
  note.value = ''
  references.value = []
  editing.value = null
  error.value = null
}

async function save() {
  if (!canSave.value) return
  saving.value = true
  error.value = null
  try {
    const result = await queue.save({ note: note.value, references: references.value }, editing.value ?? undefined)
    if (!result.ok) {
      error.value = result.message
      return
    }
    reset()
    if (result.sent) toast.add({ title: 'Idea captured', description: 'knbun starts evaluating it.', icon: 'i-lucide-lightbulb' })
    emit('saved', { sent: result.sent })
  } finally {
    saving.value = false
  }
}

// Adding a link focuses its input; removing one keeps the focus in the list of links.
const linkList = useTemplateRef<HTMLElement>('linkList')
const addLinkButton = useTemplateRef<{ $el?: HTMLElement }>('addLinkButton')
const focusLink = (at: number) => linkList.value?.querySelectorAll<HTMLInputElement>('input')[at]?.focus()

function addLink() {
  references.value.push({ url: '' })
  void nextTick(() => focusLink(references.value.length - 1))
}

function removeLink(at: number) {
  const target = focusAfterRemove(references.value.length, at)
  references.value.splice(at, 1)
  void nextTick(() => target === 'add' ? addLinkButton.value?.$el?.focus() : focusLink(target))
}

function edit(item: QueuedNote) {
  note.value = item.note
  references.value = item.references.map(reference => ({ ...reference }))
  editing.value = item.clientKey
  error.value = null
}

// A note saved earlier goes out whenever this form opens.
onMounted(() => void queue.send())

defineShortcuts({ meta_enter: { usingInput: true, handler: save } })
</script>

<template>
  <form
    class="space-y-4"
    @submit.prevent="save"
  >
    <UFormField
      :label="editing ? 'Edit note' : 'Note'"
      :error="error ?? undefined"
    >
      <UTextarea
        v-model="note"
        autofocus
        autoresize
        :rows="props.large ? 10 : 5"
        :maxrows="props.large ? 20 : 12"
        :maxlength="NOTE_MAX"
        class="w-full"
        placeholder="What is the idea? Paste links here or add them below."
        aria-label="Note"
        :ui="{ base: props.large ? 'text-regular' : '' }"
      />
    </UFormField>

    <fieldset
      ref="linkList"
      class="space-y-2"
    >
      <legend class="text-small font-medium text-highlighted">
        Links
      </legend>
      <p class="text-mini text-muted">
        Up to {{ REFERENCES_MAX }}. Links in the note are found too.
      </p>
      <IdeaLinkInput
        v-for="(reference, at) in references"
        :key="at"
        v-model="reference.url"
        :position="at + 1"
        @remove="removeLink(at)"
      />
      <UButton
        ref="addLinkButton"
        icon="i-lucide-plus"
        label="Add link"
        size="xs"
        color="neutral"
        variant="subtle"
        :disabled="!canAddLink"
        @click="addLink"
      />
    </fieldset>

    <div class="flex items-center justify-between gap-2">
      <UButton
        v-if="editing"
        label="Cancel edit"
        color="neutral"
        variant="ghost"
        @click="reset"
      />
      <span v-else />
      <UButton
        type="submit"
        label="Save"
        :size="props.large ? 'xl' : 'md'"
        :disabled="!canSave"
        :loading="saving"
      >
        <template #trailing>
          <span class="hidden items-center gap-1 sm:inline-flex">
            <UKbd value="meta" />
            <UKbd value="enter" />
          </span>
        </template>
      </UButton>
    </div>

    <IdeaQueueList @edit="edit" />
  </form>
</template>
