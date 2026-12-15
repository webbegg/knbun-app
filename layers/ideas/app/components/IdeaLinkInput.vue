<script setup lang="ts">
/** One link of the capture form: its address and a button to remove it. */
const url = defineModel<string>({ required: true })
defineProps<{ position: number }>()
const emit = defineEmits<{ remove: [] }>()
</script>

<template>
  <div class="flex items-center gap-2">
    <UInput
      v-model="url"
      type="url"
      inputmode="url"
      class="min-w-0 flex-1"
      placeholder="https://…"
      :aria-label="`Link ${position}`"
    />
    <UButton
      icon="i-lucide-x"
      color="neutral"
      variant="ghost"
      :aria-label="`Remove link ${position}`"
      @click="emit('remove')"
    />
  </div>
</template>
