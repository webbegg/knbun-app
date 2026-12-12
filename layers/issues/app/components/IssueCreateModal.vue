<script setup lang="ts">
import { TITLE_MAX } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { IssueCreateDefaults } from '../composables/useIssueActions'

// Create issue (C): title, description and property chips; ⌘/Ctrl Enter submits.
// With `parent`, the new issue is created as its sub-issue.
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ initial?: IssueCreateDefaults, parent?: Issue }>()

const { slug, team } = useIssueContext()
const { user } = useUserSession()
const { mutate } = useCreateIssueMutation(slug)

const blank = () => ({
  title: '',
  description: '',
  stateId: props.initial?.stateId ?? team.value.states[0]?.id ?? '',
  priority: props.initial?.priority ?? 0,
  assigneeId: (props.initial?.assigneeId ?? null) as string | null,
  labelIds: [...props.initial?.labelIds ?? []],
  // A sub-issue starts in its parent's project.
  projectId: (props.initial?.projectId ?? props.parent?.projectId ?? null) as string | null
})
const form = reactive(blank())

watch(open, (isOpen) => {
  if (isOpen) {
    Object.assign(form, blank())
  }
})

const canSubmit = computed(() => form.title.trim().length > 0)

function toggleLabel(labelId: string) {
  form.labelIds = form.labelIds.includes(labelId) ? form.labelIds.filter(id => id !== labelId) : [...form.labelIds, labelId]
}

function submit() {
  if (!canSubmit.value || !user.value) {
    return
  }
  const now = Date.now()
  const draft: Issue = {
    id: `draft-${crypto.randomUUID()}`,
    teamId: team.value.id,
    number: 0,
    identifier: '',
    title: form.title.trim(),
    description: form.description,
    stateId: form.stateId,
    priority: form.priority,
    assigneeId: form.assigneeId,
    parentId: props.parent?.id ?? null,
    labelIds: [...form.labelIds],
    projectId: form.projectId,
    milestoneId: null,
    creatorId: user.value.id,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    deletedBy: null
  }
  mutate({ teamKey: team.value.key, input: { ...form, title: draft.title, parentId: draft.parentId, labelIds: draft.labelIds }, draft })
  open.value = false
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="New issue"
    :ui="{ content: 'max-w-2xl top-[12%] translate-y-0 sm:top-[12%]', header: 'hidden', body: 'p-0 sm:p-0' }"
  >
    <template #content>
      <form
        class="flex flex-col"
        @submit.prevent="submit"
        @keydown.meta.enter.prevent="submit"
        @keydown.ctrl.enter.prevent="submit"
      >
        <div class="flex items-center gap-2 px-4 pt-4 text-mini text-muted">
          <UBadge
            color="neutral"
            variant="soft"
            size="sm"
            :label="team.key"
          />
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3 text-dimmed"
          />
          <span v-if="parent">New sub-issue of <span class="text-default">{{ parent.identifier }}</span></span>
          <span v-else>New issue</span>
        </div>

        <input
          v-model="form.title"
          autofocus
          :maxlength="TITLE_MAX"
          placeholder="Issue title"
          aria-label="Issue title"
          class="w-full bg-transparent px-4 pt-3 text-lg font-medium text-highlighted outline-none placeholder:text-dimmed"
        >
        <UTextarea
          v-model="form.description"
          placeholder="Add description…"
          aria-label="Description"
          variant="none"
          autoresize
          :rows="3"
          :maxrows="12"
          :ui="{ base: 'px-4 text-small' }"
        />

        <div class="flex flex-wrap items-center gap-1.5 px-4 pb-3">
          <IssuePropertyChip
            kind="state"
            :value="form.stateId"
            with-label
            @select="form.stateId = String($event)"
          />
          <IssuePropertyChip
            kind="priority"
            :value="form.priority"
            with-label
            @select="form.priority = Number($event)"
          />
          <IssuePropertyChip
            kind="assignee"
            :value="form.assigneeId"
            with-label
            @select="form.assigneeId = $event === null ? null : String($event)"
          />
          <IssuePropertyChip
            kind="project"
            :value="form.projectId"
            with-label
            @select="form.projectId = $event === null ? null : String($event)"
          />
          <IssueLabels
            :label-ids="form.labelIds"
            with-add
            @toggle="toggleLabel"
          />
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-default px-4 py-3">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="open = false"
          />
          <UButton
            type="submit"
            label="Create issue"
            :disabled="!canSubmit"
          >
            <template #trailing>
              <UKbd
                value="meta"
                color="primary"
                variant="solid"
              />
              <UKbd
                value="enter"
                color="primary"
                variant="solid"
              />
            </template>
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>
