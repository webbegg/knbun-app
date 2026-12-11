<script setup lang="ts">
// A label's color as a small dot. The color is validated as #rrggbb on the server.
defineProps<{ color: string }>()
</script>

<template>
  <span
    class="inline-block size-2 shrink-0 rounded-full"
    :style="{ backgroundColor: color }"
    aria-hidden="true"
  />
</template>
