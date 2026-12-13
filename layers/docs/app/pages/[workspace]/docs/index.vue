<script setup lang="ts">
import { buildDocTree } from '#layers/docs/shared/tree'

defineOptions({ name: 'DocsPage' })

/** The workspace-level documents as a tree. Project documents live on their project's page. */
const { slug } = useCurrentWorkspace()
const { data: docs, isPending } = useDocsQuery(slug, 'none')
const tree = computed(() => buildDocTree(docs.value ?? []))

useHead({ title: 'Documents' })

const creating = ref(false)
const route = useRoute()
watch(() => route.query.new, (value) => {
  if (value) {
    creating.value = true
    navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
  }
}, { immediate: true })

registerCommands('docs:page', () => ({
  id: 'docs-page',
  label: 'Documents',
  order: 4,
  items: [{ id: 'docs-create', label: 'New document', icon: 'i-lucide-file-plus', shortcut: 'c', onSelect: () => { creating.value = true } }]
}))
</script>

<template>
  <UDashboardPanel id="docs">
    <template #header>
      <UDashboardNavbar title="Documents">
        <template #right>
          <UButton
            icon="i-lucide-file-plus"
            label="New document"
            size="sm"
            @click="creating = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="isPending"
        class="space-y-2 p-4"
      >
        <USkeleton
          v-for="i in 3"
          :key="i"
          class="h-8 w-full"
        />
      </div>
      <UEmpty
        v-else-if="tree.length === 0"
        icon="i-lucide-file-text"
        title="No documents yet"
        description="Specs, decisions, research, notes, pitches and guidance for the whole workspace. Project documents live on their project's page."
        :actions="[{ label: 'New document', icon: 'i-lucide-file-plus', onClick: () => { creating = true } }]"
        class="m-auto"
      />
      <div
        v-else
        class="mx-auto w-full max-w-3xl py-4"
      >
        <DocTree :nodes="tree" />
      </div>
      <DocCreateModal
        v-model:open="creating"
        @created="id => navigateTo(`/${slug}/doc/${id}`)"
      />
    </template>
  </UDashboardPanel>
</template>
