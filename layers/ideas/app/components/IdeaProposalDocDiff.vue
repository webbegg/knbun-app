<script setup lang="ts">
import { wordDiff } from '#layers/ideas/app/utils/word-diff'
import { DOC_FAILED_MESSAGE, DOC_GONE_MESSAGE, docLoad } from '#layers/ideas/app/utils/doc-load'
import { DOC_KINDS } from '#layers/docs/shared/domain'

/**
 * One document of an `enrich_project` proposal (M4 S8): the current text beside the proposed one as
 * a word diff (removed words struck through, added words highlighted), or, past 3000 words, links.
 * Says which version it showed through `shown`, so accepting can name it as the base. A document
 * that is gone (404) says `null` (accepting then asks to reload); any other failed fetch says
 * nothing, so Accept and Edit stay off until a retry loads the text.
 */
const props = defineProps<{
  document: { documentId: string | null, title: string, kind: string, body: string }
}>()
const emit = defineEmits<{ shown: [documentId: string, version: number | null] }>()

const { slug } = useCurrentWorkspace()
const { data: current, error, isPending, refetch } = useProposalDocQuery(slug, () => props.document.documentId)
const load = computed(() => docLoad({ data: current.value, error: error.value }))

// `documentId` null: a new document; nothing is shown against it.
watch(load, (now) => {
  if (props.document.documentId === null) return
  if (now.state === 'loaded') emit('shown', props.document.documentId, now.version)
  else if (now.state === 'gone') emit('shown', props.document.documentId, null)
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
    <div
      v-else-if="load.state === 'failed'"
      class="flex flex-wrap items-center gap-2"
      role="alert"
    >
      <p class="text-small text-error">
        {{ DOC_FAILED_MESSAGE }}
      </p>
      <UButton
        label="Retry"
        icon="i-lucide-refresh-cw"
        size="xs"
        color="neutral"
        variant="subtle"
        @click="refetch()"
      />
    </div>
    <p
      v-else-if="!current"
      class="text-small text-error"
    >
      {{ DOC_GONE_MESSAGE }}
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
