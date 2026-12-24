<script setup lang="ts">
import type { CardId } from '#layers/boards/shared/ids'

defineOptions({ name: 'BoardPage' })

/** One board as an infinite canvas. The screen is keyed: each board gets its own sync. */
const route = useRoute()
const id = computed(() => String(route.params.id ?? '') as CardId)
</script>

<template>
  <BoardScreen
    :key="id"
    :board-id="id"
  />
</template>
