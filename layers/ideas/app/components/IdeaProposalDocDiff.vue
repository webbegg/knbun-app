<script setup lang="ts">
import { wordDiff } from '#layers/ideas/app/utils/word-diff'
import { DOC_KINDS } from '#layers/docs/shared/domain'

/**
 * One document of an `enrich_project` proposal (M4 S8): the current text beside the proposed one as
 * a word diff (removed words struck through, added words highlighted), or, past 3000 words, links.
 * Says which version it showed through `shown`, so accepting can name it as the base.
 */
const props = defineProps<{
  document: { documentId: string | null, title: string, kind: string, body: string }
}>()
const emit = defineEmits<{ shown: [documentId: string, version: number | null] }>()

const { slug } = useCurrentWorkspace()
const { data: current, error, isPending } = useProposalDocQuery(slug, () => props.document.documentId)

// `documentId` null: a new document; nothing is shown against it.
watch([current, error], () => {
  if (props.document.documentId === null) return
  if (current.value) emit('shown', props.document.documentId, current.value.version)
  else if (error.value) emit('shown', props.document.documentId, null)
}, { immediate: true })

const diff = computed(() => current.value ? wordDiff(current.value.body, props.document.body) : null)
const showProposed = ref(false)
const kindLabel = computed(() => DOC_KINDS.find(k => k.value === props.document.kind)?.label ?? props.document.kind)
</script>

<template>
  <div class="space-y-2 rounded-md border border-default p-3">
    <div class="flex flex-wrap items-center gap-2">
      <UIcon
        name="i-lucide-file-text"
        class="size-4 text-muted"
      />
      <span class="text-small font-medium text-highlighted">{{ document.title }}</span>
      <UBadge
        :label="document.documentId === null ? `New ${kindLabel.toLowerCase()}` : kindLabel"
        color="neutral"
        variant="subtle"
        size="sm"
      />
    </div>

    <template v-if="document.documentId === null">
      <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-sans text-small text-toned">{{ document.body }}</pre>
    </template>
    <USkeleton
      v-else-if="isPending"
      class="h-16 w-full"
    />
    <p
      v-else-if="error || !current"
      class="text-small text-error"
    >
      This document no longer exists. Accepting will ask you to reload.
    </p>
    <template v-else>
      <p
        v-if="current.title !== document.title"
        class="text-mini text-muted"
      >
        Title: <del class="text-muted line-through">{{ current.title }}</del> → <ins class="bg-success/15 text-highlighted no-underline">{{ document.title }}</ins>
      </p>
      <div
        v-if="diff && diff.tooLong"
        class="space-y-2 text-small"
      >
        <p class="text-muted">
          Too long to compare here
        </p>
        <div class="flex flex-wrap gap-3">
          <NuxtLink
            :to="`/${slug}/doc/${current.id}`"
            target="_blank"
            class="text-muted underline hover:text-highlighted"
          >Open the current document</NuxtLink>
          <button
            type="button"
            class="text-muted underline hover:text-highlighted"
            :aria-expanded="showProposed"
            @click="showProposed = !showProposed"
          >
            {{ showProposed ? 'Hide the proposed text' : 'Show the proposed text' }}
          </button>
        </div>
        <pre
          v-if="showProposed"
          class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-sans text-small text-toned"
        >{{ document.body }}</pre>
      </div>
      <p
        v-else-if="diff && !diff.tooLong"
        class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-small text-toned"
      >
        <template v-if="diff.segments.length === 0">
          No text in either version.
        </template>
        <template v-else-if="diff.segments.every(s => s.type === 'equal')">
          No change to the text.
        </template>
        <template v-else>
          <template
            v-for="(segment, index) in diff.segments"
            :key="index"
          >
            <del
              v-if="segment.type === 'removed'"
              class="bg-error/10 text-muted line-through"
            >{{ segment.text }}</del>
            <ins
              v-else-if="segment.type === 'added'"
              class="bg-success/15 text-highlighted no-underline"
            >{{ segment.text }}</ins>
            <span v-else>{{ segment.text }}</span>
          </template>
        </template>
      </p>
    </template>
  </div>
</template>
