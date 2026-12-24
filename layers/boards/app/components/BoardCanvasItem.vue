<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { CanvasKey } from '#layers/boards/app/engine/controller'
import type { Card } from '#layers/boards/shared/card'

/**
 * Wraps one card: placement, selection ring, drag offset and pointer wiring.
 * `floating` cards sit on the canvas at x/y; non-floating ones (column children) flow in their column.
 */
const props = withDefaults(defineProps<{ card: Card, floating?: boolean }>(), { floating: true })
const canvas = inject(CanvasKey)!
const el = useTemplateRef<HTMLDivElement>('el')

const selected = computed(() => canvas.selection.value.has(props.card.id))
/** Cards that were just created pop in (drops, pastes, rail). */
const fresh = Date.now() - props.card.createdAt < 1500
const offset = computed(() => canvas.dragOffset(props.card.id))
const dragging = computed(() => offset.value !== null)
/** Cards on the canvas get a connector handle: drag it to draw a line to another card. */
const connectable = computed(() => props.floating && canvas.detailed.value && !dragging.value && canvas.editingId.value !== props.card.id)
const connectTarget = computed(() => canvas.connectTarget.value === props.card.id)
const style = computed(() => {
  const o = offset.value
  const base: Record<string, string | number> = props.floating
    ? { left: `${props.card.x}px`, top: `${props.card.y}px`, width: `${canvas.resizing.get(props.card.id) ?? props.card.w}px`, zIndex: dragging.value ? 1_000_000 : props.card.z }
    : {}
  if (o) {
    base.transform = `translate(${o.dx}px, ${o.dy}px)`
    base.pointerEvents = 'none'
    if (!props.floating) base.zIndex = 1_000_000
  }
  return base
})

let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (el.value) canvas.measured.set(props.card.id, { w: el.value.offsetWidth, h: el.value.offsetHeight })
  })
  if (el.value) observer.observe(el.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  canvas.measured.delete(props.card.id)
})
</script>

<template>
  <div
    ref="el"
    data-card
    :data-card-id="card.id"
    :data-card-type="card.type"
    :data-x="card.x"
    :data-y="card.y"
    :data-z="card.z"
    :data-selected="selected || undefined"
    :data-column-child="floating ? undefined : ''"
    class="group/card"
    :class="[floating ? 'absolute' : 'relative', dragging ? 'cursor-grabbing' : '']"
    :style="style"
    @pointerdown="canvas.onCardPointerDown($event, card)"
    @dblclick.stop="canvas.onCardDblClick(card)"
  >
    <div
      class="rounded-[3px] transition-[box-shadow,transform] duration-(--kn-dur-quick) ease-snappy"
      :data-board-pop="fresh || undefined"
      :class="[
        selected ? 'ring-2 ring-primary ring-offset-1 ring-offset-transparent' : '',
        connectTarget ? 'ring-2 ring-primary/70 ring-offset-4 ring-offset-transparent' : '',
        dragging ? 'shadow-2xl -rotate-[0.6deg] scale-[1.015]' : ''
      ]"
    >
      <slot />
    </div>
    <div
      v-if="connectable"
      data-connector
      class="absolute left-full top-1/2 flex h-10 w-6 -translate-y-1/2 cursor-crosshair items-center justify-center opacity-0 transition-opacity duration-(--kn-dur-quick) ease-snappy group-hover/card:opacity-100"
      :class="selected ? 'opacity-100' : ''"
      title="Drag to connect to another card"
      @pointerdown.stop="canvas.startConnect($event, card)"
      @dblclick.stop
    >
      <span class="size-3 rounded-full bg-default shadow-sm ring-2 ring-primary/70 transition duration-(--kn-dur-quick) ease-snappy hover:scale-125 hover:bg-primary" />
    </div>
  </div>
</template>
