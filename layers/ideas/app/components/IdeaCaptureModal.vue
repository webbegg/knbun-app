<script setup lang="ts">
/**
 * The capture box (M4 S7): "Capture idea", shift C. Opened as an overlay from a command, so it is
 * available on every page of the workspace. It closes once the note has been sent.
 */
const open = defineModel<boolean>('open', { default: false })
</script>

<template>
  <UModal
    v-model:open="open"
    title="Capture idea"
    description="A short note and the links that go with it. knbun evaluates it and proposes what to do."
    :ui="{ content: 'max-w-xl' }"
  >
    <template #body>
      <IdeaCaptureForm @saved="result => { if (result.sent) open = false }" />
    </template>
  </UModal>
</template>
