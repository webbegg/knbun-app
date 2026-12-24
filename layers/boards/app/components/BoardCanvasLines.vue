<script setup lang="ts">
import { computed, inject, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { CardOf } from '#layers/boards/shared/card'
import { CanvasKey } from '#layers/boards/app/engine/controller'

/**
 * Lines and arrows between cards, drawn behind the cards (inside the world, so they pan and
 * zoom with it), with their labels, the selected line's handles and the line being drawn.
 */
const canvas = inject(CanvasKey)!
const k = computed(() => canvas.viewport.value.k)
const geom = (id: string) => canvas.lineGeoms.value.get(id as CardOf<'line'>['id'])!
const isSelected = (id: string) => canvas.selection.value.has(id as CardOf<'line'>['id'])

/** The one selected line, when it's the whole selection (it gets handles). */
const selectedLine = computed(() => {
  const s = canvas.selection.value
  if (s.size !== 1 || canvas.drag.value) return null
  const card = canvas.cardMap.value.get([...s][0]!)
  return card?.type === 'line' && canvas.lineGeoms.value.has(card.id) ? card : null
})
/** Handles keep their size on screen at any zoom. */
const handleStyle = (p: { x: number, y: number }, z: number) => ({ left: `${p.x}px`, top: `${p.y}px`, zIndex: z, transform: `translate(-50%, -50%) scale(${1 / k.value})` })

// ---- label editing (double-click a line, Enter, or the toolbar) ----
const editingLine = computed(() => {
  const id = canvas.editingId.value
  const card = id ? canvas.cardMap.value.get(id) : undefined
  return card?.type === 'line' ? card : null
})
const draft = ref('')
const input = useTemplateRef<HTMLInputElement[]>('labelInput')
watch(editingLine, async (line) => {
  if (!line) return
  draft.value = line.content.label
  await nextTick()
  input.value?.[0]?.focus()
  input.value?.[0]?.select()
}, { immediate: true })
const commitLabel = (line: CardOf<'line'>) => {
  if (canvas.editingId.value !== line.id) return
  const label = draft.value.trim().slice(0, 500)
  canvas.startEditing(null)
  if (label !== line.content.label) canvas.updateLine(line, { label })
}
</script>

<template>
  <svg
    data-lines
    class="pointer-events-none absolute left-0 top-0 overflow-visible"
    width="1"
    height="1"
    :style="{ zIndex: -1_000_000 }"
  >
    <g
      v-for="line in canvas.visibleLines.value"
      :key="line.id"
      data-line
      :data-line-id="line.id"
      :data-selected="isSelected(line.id) || undefined"
      class="group/line"
      :class="line.color ? '' : 'text-muted'"
      :style="line.color ? { color: line.color } : undefined"
    >
      <path
        data-line-hit
        :d="geom(line.id).path"
        fill="none"
        stroke="transparent"
        :stroke-width="Math.max(14, 14 / k)"
        class="cursor-pointer [pointer-events:stroke]"
        @pointerdown="canvas.onLinePointerDown($event, line)"
        @dblclick.stop="canvas.onCardDblClick(line)"
      />
      <path
        v-if="isSelected(line.id)"
        :d="geom(line.id).path"
        fill="none"
        class="stroke-primary/30"
        stroke-width="7"
        stroke-linecap="round"
      />
      <path
        :d="geom(line.id).path"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        :stroke-dasharray="line.content.dashed ? '7 6' : undefined"
        class="transition-[stroke-width] duration-(--kn-dur-quick) ease-snappy [stroke-width:2] group-hover/line:[stroke-width:2.75]"
      />
      <path
        v-if="geom(line.id).arrowStart"
        :d="geom(line.id).arrowStart!"
        fill="currentColor"
        stroke="currentColor"
        stroke-linejoin="round"
        stroke-width="1.5"
      />
      <path
        v-if="geom(line.id).arrowEnd"
        :d="geom(line.id).arrowEnd!"
        fill="currentColor"
        stroke="currentColor"
        stroke-linejoin="round"
        stroke-width="1.5"
      />
    </g>
    <g
      v-if="canvas.draftGeom.value"
      data-line-draft
      class="text-primary"
    >
      <path
        :d="canvas.draftGeom.value.path"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      />
      <path
        v-if="canvas.draftGeom.value.arrowEnd"
        :d="canvas.draftGeom.value.arrowEnd"
        fill="currentColor"
      />
    </g>
  </svg>

  <template
    v-for="line in canvas.visibleLines.value"
    :key="`label-${line.id}`"
  >
    <div
      v-if="line.content.label || editingLine?.id === line.id"
      data-line-label
      :data-line-id="line.id"
      class="absolute -translate-x-1/2 -translate-y-1/2"
      :style="{ left: `${geom(line.id).mid.x}px`, top: `${geom(line.id).mid.y}px`, zIndex: editingLine?.id === line.id ? 1_000_002 : -999_999 }"
      @pointerdown="editingLine?.id === line.id ? $event.stopPropagation() : canvas.onLinePointerDown($event, line)"
      @dblclick.stop="canvas.onCardDblClick(line)"
    >
      <input
        v-if="editingLine?.id === line.id"
        ref="labelInput"
        v-model="draft"
        data-line-label-input
        aria-label="Line label"
        placeholder="Label"
        maxlength="500"
        class="w-44 rounded-md bg-default px-2 py-1 text-center text-xs font-medium text-highlighted shadow-md ring-2 ring-primary outline-none"
        @keydown.enter.prevent="commitLabel(line)"
        @blur="commitLabel(line)"
      >
      <span
        v-else
        class="block max-w-60 cursor-pointer rounded-md bg-default px-2 py-0.5 text-center text-xs/5 font-medium whitespace-pre-wrap text-default shadow-xs ring ring-default"
        :class="isSelected(line.id) ? 'ring-primary/60' : ''"
      >{{ line.content.label }}</span>
    </div>
  </template>

  <template v-if="selectedLine">
    <div
      v-for="end in (['from', 'to'] as const)"
      :key="end"
      :data-line-end="end"
      class="absolute size-3.5 cursor-grab rounded-full border-2 border-primary shadow-sm transition-colors duration-(--kn-dur-quick) ease-snappy active:cursor-grabbing"
      :class="selectedLine.content[end]._tag === 'card' ? 'bg-primary' : 'bg-default'"
      :title="selectedLine.content[end]._tag === 'card' ? 'Drag to move this end to another card, or off it' : 'Drag onto a card to attach this end'"
      :style="handleStyle(geom(selectedLine.id)[end], 1_000_001)"
      @pointerdown="canvas.startEndDrag($event, selectedLine, end)"
    />
    <div
      v-if="!selectedLine.content.label && editingLine?.id !== selectedLine.id"
      data-line-bend
      class="absolute size-3 cursor-move rounded-full bg-default ring-2 ring-primary/70 shadow-sm"
      title="Drag to curve the line"
      :style="handleStyle(geom(selectedLine.id).mid, 1_000_001)"
      @pointerdown="canvas.startBend($event, selectedLine)"
      @dblclick.stop="canvas.onCardDblClick(selectedLine)"
    />
  </template>
</template>
