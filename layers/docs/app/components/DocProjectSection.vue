<script setup lang="ts">
import { buildDocTree } from '#layers/docs/shared/tree'

/** The project page's Documents section: the project's document tree and "New document". */
const props = defineProps<{ projectId: string }>()
const { slug } = useCurrentWorkspace()
const { data: docs, isPending } = useDocsQuery(slug, () => props.projectId)
const tree = computed(() => buildDocTree(docs.value ?? []))
const creating = ref(false)
</script>

<template>
  <section aria-label="Documents">
    <div class="flex items-center justify-between pb-2">
      <h2 class="text-small font-medium text-highlighted">
        Documents
      </h2>
      <UButton
        icon="i-lucide-file-plus"
        label="New document"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="creating = true"
      />
    </div>
    <USkeleton
      v-if="isPending"
      class="h-8 w-full"
    />
    <p
      v-else-if="tree.length === 0"
      class="text-small text-muted"
    >
      No documents yet: write the spec, the decisions or guidance for agents here.
    </p>
    <DocTree
      v-else
      :nodes="tree"
    />
    <DocCreateModal
      v-model:open="creating"
      :project-id="projectId"
      @created="id => navigateTo(`/${slug}/doc/${id}`)"
    />
  </section>
</template>
