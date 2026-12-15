<script setup lang="ts">
import { revisionOrigin } from '#layers/docs/app/utils/revision-origin'
import { queryState } from '#layers/ui/app/utils/query-state'
import type { Doc, DocRevision } from '#layers/docs/shared/domain'

/** The document's revisions, newest first, agent ones marked; one can be viewed and restored. */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ doc: Doc }>()
const emit = defineEmits<{ restore: [revision: DocRevision] }>()

const { slug } = useCurrentWorkspace()
const { data: revisions, error: revisionsError, isLoading: revisionsLoading, refetch: refetchRevisions } = useDocRevisionsQuery(slug, () => props.doc.id, open)
const selectedId = ref<string | null>(null)
watch(open, (isOpen) => {
  if (!isOpen) {
    selectedId.value = null
  }
})
const { data: selected, error: selectedError, isLoading: selectedLoading, refetch: refetchSelected } = useDocRevisionQuery(slug, () => props.doc.id, selectedId)
// A failed load shows the error with a retry, never a skeleton forever or an empty list.
const listState = computed(() => queryState({ data: revisions.value, error: revisionsError.value }))
const selectedState = computed(() => queryState({ data: selected.value, error: selectedError.value }))
/** The newest revision is the current text: nothing to restore. */
const isCurrent = computed(() => selectedId.value !== null && revisions.value?.[0]?.id === selectedId.value)
</script>

<template>
  <USlideover
    v-model:open="open"
    title="History"
    :description="doc.title"
  >
    <template #body>
      <div
        v-if="selectedId"
        class="space-y-3"
      >
        <UButton
          icon="i-lucide-arrow-left"
          label="All versions"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="selectedId = null"
        />
        <div
          v-if="selectedState === 'failed'"
          class="flex flex-wrap items-center gap-2"
          role="alert"
        >
          <p class="text-small text-error">
            Could not load this version.
          </p>
          <UButton
            label="Retry"
            icon="i-lucide-refresh-cw"
            size="xs"
            color="neutral"
            variant="subtle"
            :loading="selectedLoading"
            @click="refetchSelected()"
          />
        </div>
        <USkeleton
          v-else-if="!selected"
          class="h-24 w-full"
        />
        <template v-else>
          <UAlert
            v-if="selectedState === 'stale'"
            role="alert"
            icon="i-lucide-circle-alert"
            color="warning"
            variant="subtle"
            title="Could not refresh this version"
            description="Showing what was loaded before."
            :actions="[{ label: 'Retry', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'subtle', loading: selectedLoading, onClick: () => void refetchSelected() }]"
          />
          <h3 class="font-semibold text-highlighted">
            {{ selected.title }}
          </h3>
          <p class="text-mini text-muted">
            {{ selected.author?.name ?? 'Former member' }} · {{ formatRelativeTime(selected.updatedAt) }}
          </p>
          <NuxtLink
            v-if="revisionOrigin(slug, selected.idea)"
            :to="revisionOrigin(slug, selected.idea)!.to"
            class="inline-flex items-center gap-1 text-mini text-muted underline hover:text-highlighted"
          >
            <UIcon
              name="i-lucide-lightbulb"
              class="size-3.5"
            />
            {{ revisionOrigin(slug, selected.idea)!.label }}
          </NuxtLink>
          <IssueMarkdownEditor
            :key="selected.id"
            :model-value="selected.body"
            :editable="false"
          />
          <UButton
            v-if="!isCurrent"
            icon="i-lucide-history"
            label="Restore this version"
            @click="emit('restore', selected); open = false"
          />
        </template>
      </div>
      <div
        v-else-if="listState === 'failed'"
        class="flex flex-wrap items-center gap-2"
        role="alert"
      >
        <p class="text-small text-error">
          Could not load the history.
        </p>
        <UButton
          label="Retry"
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="subtle"
          :loading="revisionsLoading"
          @click="refetchRevisions()"
        />
      </div>
      <div
        v-else-if="!revisions"
        class="space-y-2"
      >
        <USkeleton
          v-for="i in 3"
          :key="i"
          class="h-10 w-full"
        />
      </div>
      <UAlert
        v-if="!selectedId && listState === 'stale'"
        role="alert"
        icon="i-lucide-circle-alert"
        color="warning"
        variant="subtle"
        class="mb-2"
        title="Could not refresh the history"
        description="Showing what was loaded before."
        :actions="[{ label: 'Retry', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'subtle', loading: revisionsLoading, onClick: () => void refetchRevisions() }]"
      />
      <ul
        v-if="!selectedId && listState !== 'failed' && revisions"
        class="space-y-1"
      >
        <li
          v-for="(revision, index) in revisions"
          :key="revision.id"
        >
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-small hover:bg-elevated/60"
            @click="selectedId = revision.id"
          >
            <IssueAssigneeAvatar :member="revision.author" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-highlighted">{{ revision.author?.name ?? 'Former member' }}</span>
              <span class="block truncate text-mini text-muted">{{ revision.title }} · {{ formatRelativeTime(revision.updatedAt) }}</span>
            </span>
            <UBadge
              v-if="revision.author?.kind === 'agent'"
              label="Agent"
              icon="i-lucide-bot"
              size="sm"
              color="neutral"
              variant="subtle"
            />
            <UBadge
              v-if="index === 0"
              label="Current"
              size="sm"
              variant="outline"
            />
          </button>
          <NuxtLink
            v-if="revisionOrigin(slug, revision.idea)"
            :to="revisionOrigin(slug, revision.idea)!.to"
            class="flex items-center gap-1 truncate px-2 pb-1 ps-9 text-mini text-muted underline hover:text-highlighted"
          >
            <UIcon
              name="i-lucide-lightbulb"
              class="size-3.5 shrink-0"
            />
            {{ revisionOrigin(slug, revision.idea)!.label }}
          </NuxtLink>
        </li>
      </ul>
    </template>
  </USlideover>
</template>
