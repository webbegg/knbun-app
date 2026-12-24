<script setup lang="ts">
import type { CardOf } from '#layers/boards/shared/card'
import { CanvasKey } from '#layers/boards/app/engine/controller'
import type { DropdownMenuItem } from '@nuxt/ui'
import { CARD_COLORS } from '#layers/boards/app/utils/card-registry'

/** Above a selected line: arrowheads, dashed, straighten, color, label, delete. */
const props = defineProps<{ line: CardOf<'line'> }>()
const canvas = inject(CanvasKey)!
const c = computed(() => props.line.content)
const set = (patch: Partial<CardOf<'line'>['content']>) => canvas.updateLine(props.line, patch)

const colors = computed<DropdownMenuItem[][]>(() => [CARD_COLORS.map(color => ({
  label: color.name,
  icon: color.value ? 'i-lucide-circle' : 'i-lucide-circle-off',
  ui: color.value ? { itemLeadingIcon: 'fill-current' } : undefined,
  style: color.value ? { color: color.value } : undefined,
  onSelect: () => canvas.apply([{ _tag: 'update', id: props.line.id, rev: props.line.rev, set: { color: color.value } }])
}))])

const remove = () => {
  canvas.select([props.line.id])
  canvas.deleteSelection()
}
</script>

<template>
  <div
    role="toolbar"
    aria-label="Line"
    class="flex items-center gap-0.5 rounded-lg bg-default/95 p-1 shadow-lg ring ring-default backdrop-blur"
  >
    <UTooltip text="Arrow at the start">
      <UButton
        data-line-arrow-start
        icon="i-lucide-move-left"
        size="xs"
        color="neutral"
        :variant="c.arrowStart ? 'soft' : 'ghost'"
        :aria-pressed="c.arrowStart"
        aria-label="Arrow at the start"
        @click="set({ arrowStart: !c.arrowStart })"
      />
    </UTooltip>
    <UTooltip text="Arrow at the end">
      <UButton
        data-line-arrow-end
        icon="i-lucide-move-right"
        size="xs"
        color="neutral"
        :variant="c.arrowEnd ? 'soft' : 'ghost'"
        :aria-pressed="c.arrowEnd"
        aria-label="Arrow at the end"
        @click="set({ arrowEnd: !c.arrowEnd })"
      />
    </UTooltip>
    <UTooltip text="Dashed">
      <UButton
        data-line-dashed
        size="xs"
        color="neutral"
        :variant="c.dashed ? 'soft' : 'ghost'"
        :aria-pressed="c.dashed"
        aria-label="Dashed"
        @click="set({ dashed: !c.dashed })"
      >
        <svg
          viewBox="0 0 16 16"
          class="size-4"
        ><path
          d="M1.5 8h3M6.5 8h3M11.5 8h3"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
        /></svg>
      </UButton>
    </UTooltip>
    <UTooltip
      v-if="c.bend !== 0"
      text="Straighten"
    >
      <UButton
        data-line-straighten
        icon="i-lucide-minus"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Straighten"
        @click="set({ bend: 0 })"
      />
    </UTooltip>
    <span class="mx-0.5 h-5 w-px bg-(--ui-border)" />
    <UDropdownMenu
      :items="colors"
      :modal="false"
      :content="{ align: 'center' }"
    >
      <UButton
        data-line-color
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Color"
      >
        <span
          class="size-3.5 rounded-full ring ring-default"
          :class="line.color ? '' : 'bg-(--ui-text-muted)'"
          :style="line.color ? { background: line.color } : undefined"
        />
      </UButton>
    </UDropdownMenu>
    <UTooltip text="Label (double-click the line)">
      <UButton
        data-line-label-edit
        icon="i-lucide-type"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Label"
        @click="canvas.startEditing(line.id)"
      />
    </UTooltip>
    <UTooltip text="Delete line">
      <UButton
        data-line-delete
        icon="i-lucide-trash-2"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Delete line"
        @click="remove"
      />
    </UTooltip>
  </div>
</template>
