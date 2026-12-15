<script setup lang="ts">
import { proposalDraft, proposalEdits } from '#layers/ideas/app/utils/proposal-edit'
import { PROPOSAL_KIND_DISPLAY } from '#layers/ideas/app/utils/idea-display'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import {
  ENRICH_BODY_MAX, ISSUE_DESCRIPTION_MAX, ISSUE_TITLE_MAX, PITCH_MAX, PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, DISCARD_REASON_MAX
} from '#layers/ideas/shared/proposals'

/**
 * Edit, then accept (M4 S6, S8): the fields of the proposal's payload. Saving sends only what
 * changed as `edits`; the proposal is accepted as edited.
 */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  proposal: IdeaProposal
  busy?: boolean
  /** Edits set aside earlier (S9): the dialog opens with them applied. */
  initialEdits?: Record<string, unknown> | null
}>()
const emit = defineEmits<{ save: [edits: Record<string, unknown>], aside: [edits: Record<string, unknown> | null] }>()

interface DocDraft { documentId: string | null, title: string, kind: string, body: string }
interface IssueDraft { title: string, description: string }

/** The fields a proposal's payload may have, by kind. */
type Draft = { documents?: DocDraft[], issues?: IssueDraft[], name?: string, description?: string, pitch?: string, reason?: string }

const draft = ref<Draft>({})
watch(open, (isOpen) => {
  if (isOpen) draft.value = proposalDraft(props.proposal.kind, { ...props.proposal.payload, ...props.initialEdits } as typeof props.proposal.payload) as Draft
}, { immediate: true })

const docs = computed(() => draft.value.documents)
const issues = computed(() => draft.value.issues)
const edits = computed(() => proposalEdits(props.proposal.kind, props.proposal.payload, draft.value))

function save() {
  if (!open.value || !edits.value || props.busy) return
  emit('save', edits.value)
}
defineShortcuts({ meta_enter: { usingInput: true, handler: save } })
</script>

<template>
  <UModal
    v-model:open="open"
    :title="`Edit: ${PROPOSAL_KIND_DISPLAY[proposal.kind].label.toLowerCase()}`"
    description="Change what knbun proposes, then accept it. Only what you change is sent."
    :ui="{ content: 'max-w-2xl' }"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="save"
      >
        <template v-if="docs">
          <div
            v-for="(document, index) in docs"
            :key="document.documentId ?? `new-${index}`"
            class="space-y-2"
          >
            <UFormField :label="document.documentId === null ? 'New document title' : 'Document title'">
              <UInput
                v-model="document.title"
                class="w-full"
                :maxlength="200"
              />
            </UFormField>
            <UFormField label="Text">
              <UTextarea
                v-model="document.body"
                class="w-full"
                autoresize
                :rows="8"
                :maxrows="20"
                :maxlength="ENRICH_BODY_MAX"
                aria-label="Document text"
              />
            </UFormField>
          </div>
        </template>

        <template v-else-if="issues">
          <div
            v-for="(issue, index) in issues"
            :key="index"
            class="space-y-2 rounded-md border border-default p-3"
          >
            <UFormField :label="`Issue ${index + 1} title`">
              <UInput
                v-model="issue.title"
                class="w-full"
                :maxlength="ISSUE_TITLE_MAX"
              />
            </UFormField>
            <UFormField label="Description">
              <UTextarea
                v-model="issue.description"
                class="w-full"
                autoresize
                :rows="3"
                :maxlength="ISSUE_DESCRIPTION_MAX"
                aria-label="Issue description"
              />
            </UFormField>
            <UButton
              v-if="issues.length > 1"
              label="Remove this issue"
              icon="i-lucide-trash-2"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="issues.splice(index, 1)"
            />
          </div>
        </template>

        <template v-else-if="proposal.kind === 'new_project'">
          <UFormField label="Name">
            <UInput
              v-model="(draft.name as string)"
              class="w-full"
              :maxlength="PROJECT_NAME_MAX"
            />
          </UFormField>
          <UFormField label="Summary">
            <UTextarea
              v-model="(draft.description as string)"
              class="w-full"
              autoresize
              :rows="2"
              :maxlength="PROJECT_DESCRIPTION_MAX"
              aria-label="Summary"
            />
          </UFormField>
          <UFormField label="Pitch">
            <UTextarea
              v-model="(draft.pitch as string)"
              class="w-full"
              autoresize
              :rows="8"
              :maxrows="20"
              :maxlength="PITCH_MAX"
              aria-label="Pitch"
            />
          </UFormField>
        </template>

        <UFormField
          v-else
          label="Reason"
        >
          <UTextarea
            v-model="(draft.reason as string)"
            class="w-full"
            autoresize
            :rows="3"
            :maxlength="DISCARD_REASON_MAX"
            aria-label="Reason"
          />
        </UFormField>

        <div class="flex items-center justify-end gap-2">
          <UButton
            label="Put aside"
            icon="i-lucide-inbox"
            color="neutral"
            variant="ghost"
            class="me-auto"
            :disabled="busy"
            @click="emit('aside', edits)"
          />
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="open = false"
          />
          <UButton
            type="submit"
            label="Accept with changes"
            :disabled="!edits"
            :loading="busy"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
