<script setup lang="ts">
import { DOC_KINDS } from '#layers/docs/shared/domain'
import type { DocKind } from '#layers/docs/shared/domain'

/** A document kind's icon, named for screen readers and on hover. */
const props = defineProps<{ kind: DocKind }>()
const meta = computed(() => DOC_KINDS.find(k => k.value === props.kind) ?? DOC_KINDS[4])
</script>

<template>
  <UIcon
    :name="meta.icon"
    :aria-label="meta.label"
    role="img"
    class="size-4 shrink-0 text-muted"
  >
    <title>{{ meta.label }}</title>
  </UIcon>
</template>
