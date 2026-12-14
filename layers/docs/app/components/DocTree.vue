<script setup lang="ts">
import type { DocSummary } from '#layers/docs/shared/domain'
import type { DocNode } from '#layers/docs/shared/tree'

defineOptions({ name: 'DocTree' })

/** Documents and their sub-documents as nested links, each level indented. */
defineProps<{ nodes: DocNode<DocSummary>[], depth?: number }>()
const { slug } = useCurrentWorkspace()
</script>

<template>
  <ul :class="depth ? 'ms-4 border-s border-muted ps-2' : undefined">
    <li
      v-for="node in nodes"
      :key="node.doc.id"
    >
      <NuxtLink
        :to="`/${slug}/doc/${node.doc.id}`"
        class="flex h-8 items-center gap-2 rounded-md px-2 text-small transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-elevated/60"
      >
        <DocKindIcon :kind="node.doc.kind" />
        <span class="truncate text-highlighted">{{ node.doc.title }}</span>
        <UBadge
          v-if="node.doc.updatedBy?.kind === 'agent'"
          label="Agent"
          size="sm"
          color="neutral"
          variant="subtle"
          class="ms-auto shrink-0"
          :title="`Last edited by ${node.doc.updatedBy.name}`"
        />
      </NuxtLink>
      <DocTree
        v-if="node.children.length"
        :nodes="node.children"
        :depth="(depth ?? 0) + 1"
      />
    </li>
  </ul>
</template>
