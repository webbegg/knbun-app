<script setup lang="ts">
import { LABEL_COLORS } from '#layers/labels/shared/labels'

// A label's color dot that opens a row of swatches.
const props = defineProps<{ color: string, label?: string }>()
const emit = defineEmits<{ select: [color: string] }>()
const open = ref(false)

function pick(color: string) {
  open.value = false
  if (color !== props.color) {
    emit('select', color)
  }
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', sideOffset: 4 }"
  >
    <UButton
      color="neutral"
      variant="ghost"
      size="xs"
      square
      :aria-label="label ?? 'Change color'"
      class="p-1.5"
    >
      <span
        class="block size-3 rounded-full"
        :style="{ backgroundColor: color }"
      />
    </UButton>
    <template #content>
      <div
        class="grid grid-cols-5 gap-1.5 p-2"
        role="radiogroup"
        aria-label="Color"
      >
        <button
          v-for="swatch in LABEL_COLORS"
          :key="swatch"
          type="button"
          role="radio"
          :aria-checked="swatch === color"
          :aria-label="swatch"
          class="flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-(--ui-bg-elevated) hover:ring-1 hover:ring-accented"
          :class="swatch === color && 'ring-2 ring-primary'"
          @click="pick(swatch)"
        >
          <span
            class="block size-4 rounded-full"
            :style="{ backgroundColor: swatch }"
          />
        </button>
      </div>
    </template>
  </UPopover>
</template>
