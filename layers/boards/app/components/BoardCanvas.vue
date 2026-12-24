<script setup lang="ts">
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import { computed, onBeforeUnmount, onMounted, provide, ref, useTemplateRef, watch } from 'vue'
import { type CanvasModel, type CanvasOptions, CanvasKey, createCanvasController } from '#layers/boards/app/engine/controller'
import { MAX_ZOOM, MIN_ZOOM, type Viewport } from '#layers/boards/app/engine/viewport'
import type { Card, CardOf } from '#layers/boards/shared/card'

const ease = (t: number) => 1 - (1 - t) ** 3

const props = defineProps<{ model: CanvasModel, options?: CanvasOptions }>()
defineSlots<{
  'card'(props: { card: Card }): unknown
  /** Shown above the one selected line (arrows, style, color…). */
  'line-toolbar'(props: { line: CardOf<'line'> }): unknown
  'overlay'(props: Record<string, never>): unknown
  'empty'(props: Record<string, never>): unknown
}>()

const canvas = createCanvasController(props.model, props.options)
provide(CanvasKey, canvas)
defineExpose({ canvas })

const root = useTemplateRef<HTMLDivElement>('root')
const panning = ref(false)
const v = canvas.viewport
const worldStyle = computed(() => ({ transform: `translate(${v.value.x}px, ${v.value.y}px) scale(${v.value.k})` }))
const gridStyle = computed(() => {
  // U11: dots never get denser than 12px on screen (no moiré when zoomed far out).
  let step = 24
  while (step * v.value.k < 12) step *= 4
  const s = step * v.value.k
  return { backgroundSize: `${s}px ${s}px`, backgroundPosition: `${v.value.x}px ${v.value.y}px` }
})
const dotGrid = {
  backgroundColor: 'var(--ui-bg)',
  backgroundImage: 'radial-gradient(circle, color-mix(in oklab, var(--ui-text-dimmed) 28%, transparent) 1px, transparent 1px)'
}
/**
 * While the view moves the world gets its own compositor layer, so panning/zooming moves
 * pixels instead of repainting every card each frame (the grid behind it repaints too).
 * Dropped once still, so text re-rasterizes crisply at the new zoom.
 */
const moving = ref(false)
let still: ReturnType<typeof setTimeout> | undefined
watch(v, () => {
  moving.value = true
  clearTimeout(still)
  still = setTimeout(() => {
    moving.value = false
  }, 200)
})
const zoomLabel = computed(() => `${Math.round(v.value.k * 100)}%`)
const guides = computed(() => canvas.drag.value?.guides ?? [])

/** The toolbar's line: the whole selection, not being dragged or labelled; and where it goes on screen. */
const toolbar = computed(() => {
  const s = canvas.selection.value
  if (s.size !== 1 || canvas.drag.value || canvas.lineEdit.value || canvas.editingId.value) return null
  const line = canvas.cardMap.value.get([...s][0]!)
  const g = line?.type === 'line' ? canvas.lineGeoms.value.get(line.id) : undefined
  if (!line || line.type !== 'line' || !g) return null
  const top = Math.min(g.from.y, g.to.y, g.mid.y) * v.value.k + v.value.y
  return {
    line,
    left: Math.min(Math.max(g.mid.x * v.value.k + v.value.x, 150), Math.max(150, canvas.size.value.w - 150)),
    top: Math.max(top - 56, 8)
  }
})

let zoomer: ZoomBehavior<HTMLDivElement, unknown> | null = null
let resizeObserver: ResizeObserver | null = null

const onWheel = (e: WheelEvent) => {
  // Plain wheel / two-finger scroll pans; Cmd/Ctrl+wheel and pinch (ctrlKey) zoom via d3-zoom.
  if (e.ctrlKey || e.metaKey || !zoomer || !root.value) return
  e.preventDefault()
  zoomer.translateBy(select(root.value), -e.deltaX / v.value.k, -e.deltaY / v.value.k)
}

onMounted(() => {
  const el = root.value!
  const sel = select(el)
  zoomer = zoom<HTMLDivElement, unknown>()
    .scaleExtent([MIN_ZOOM, MAX_ZOOM])
    .filter((event: Event) => {
      if (event.type === 'wheel') return (event as WheelEvent).ctrlKey || (event as WheelEvent).metaKey
      if (event.type.startsWith('touch')) return true
      const me = event as MouseEvent
      return canvas.spaceDown.value || me.button === 1
    })
    .on('start', () => {
      panning.value = true
    })
    .on('zoom', (event: { transform: { x: number, y: number, k: number } }) => {
      const t = event.transform
      canvas.viewport.value = { x: t.x, y: t.y, k: t.k }
    })
    .on('end', () => {
      panning.value = false
    })
  sel.call(zoomer).on('dblclick.zoom', null)
  let frame = 0
  canvas.attach(el, (next: Viewport, animate: boolean) => {
    cancelAnimationFrame(frame)
    const to = (vp: Viewport) => sel.call(zoomer!.transform, zoomIdentity.translate(vp.x, vp.y).scale(vp.k))
    if (!animate) return to(next)
    // Interpolate in log-zoom space so zooms feel even; 220ms ease-out.
    const from = canvas.viewport.value
    const start = performance.now()
    const step = (now: number) => {
      const t = ease(Math.min(1, (now - start) / 220))
      const k = Math.exp(Math.log(from.k) + (Math.log(next.k) - Math.log(from.k)) * t)
      to({ k, x: from.x + (next.x - from.x) * t, y: from.y + (next.y - from.y) * t })
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  })
  el.addEventListener('wheel', onWheel, { passive: false })
  resizeObserver = new ResizeObserver(([entry]) => {
    if (entry) canvas.size.value = { w: entry.contentRect.width, h: entry.contentRect.height }
  })
  resizeObserver.observe(el)
  window.addEventListener('keydown', canvas.onKeyDown)
  window.addEventListener('keyup', canvas.onKeyUp)
  window.addEventListener('paste', canvas.onPaste)
})

onBeforeUnmount(() => {
  clearTimeout(still)
  root.value?.removeEventListener('wheel', onWheel)
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', canvas.onKeyDown)
  window.removeEventListener('keyup', canvas.onKeyUp)
  window.removeEventListener('paste', canvas.onPaste)
  canvas.dispose()
  canvas.detach()
})
</script>

<template>
  <div
    ref="root"
    data-canvas
    class="relative size-full overflow-hidden select-none touch-none"
    :class="{ 'cursor-grab': canvas.spaceDown.value && !panning, 'cursor-grabbing': panning }"
    :style="[gridStyle, dotGrid]"
    @pointerdown="canvas.onBackgroundPointerDown"
    @pointermove="canvas.onPointerTrack"
    @dblclick="canvas.onBackgroundDblClick"
    @dragover="canvas.onExternalDragOver"
    @drop="canvas.onExternalDrop"
  >
    <div
      data-world
      class="absolute left-0 top-0 origin-top-left"
      :class="moving ? 'will-change-transform' : ''"
      :data-viewport="`${v.x},${v.y},${v.k}`"
      :style="worldStyle"
    >
      <BoardCanvasLines />
      <BoardCanvasItem
        v-for="card in canvas.visibleCards.value"
        :key="card.id"
        :card="card"
      >
        <slot
          name="card"
          :card="card"
        />
      </BoardCanvasItem>

      <svg
        v-if="guides.length"
        class="pointer-events-none absolute left-0 top-0 overflow-visible"
        width="1"
        height="1"
      >
        <line
          v-for="(g, i) in guides"
          :key="i"
          :x1="g.axis === 'x' ? g.at : g.from"
          :x2="g.axis === 'x' ? g.at : g.to"
          :y1="g.axis === 'x' ? g.from : g.at"
          :y2="g.axis === 'x' ? g.to : g.at"
          class="stroke-primary"
          :stroke-width="1 / v.k"
          stroke-dasharray="4 3"
        />
      </svg>

      <div
        v-if="canvas.marquee.value"
        data-marquee
        class="pointer-events-none absolute rounded-sm border border-primary/60 bg-primary/8"
        :style="{
          left: `${canvas.marquee.value.x}px`,
          top: `${canvas.marquee.value.y}px`,
          width: `${canvas.marquee.value.w}px`,
          height: `${canvas.marquee.value.h}px`,
          borderWidth: `${1 / v.k}px`
        }"
      />
    </div>

    <div
      v-if="canvas.topLevel.value.length === 0"
      class="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <slot name="empty" />
    </div>

    <div
      v-if="toolbar"
      data-line-toolbar
      data-canvas-ui
      class="absolute z-10 -translate-x-1/2"
      :style="{ left: `${toolbar.left}px`, top: `${toolbar.top}px` }"
      @pointerdown.stop
      @dblclick.stop
    >
      <slot
        name="line-toolbar"
        :line="toolbar.line"
      />
    </div>

    <slot name="overlay" />

    <div
      data-canvas-ui
      class="absolute bottom-4 right-4 flex items-center gap-0.5 rounded-lg bg-default/90 p-1 shadow-sm ring ring-default backdrop-blur"
      @pointerdown.stop
      @dblclick.stop
    >
      <UButton
        icon="i-lucide-minus"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Zoom out"
        @click="canvas.zoomBy(0.8)"
      />
      <button
        type="button"
        data-zoom-label
        class="min-w-12 rounded px-1 text-center text-xs tabular-nums text-muted hover:bg-elevated"
        title="Reset to 100%"
        @click="canvas.zoomTo(1)"
      >
        {{ zoomLabel }}
      </button>
      <UButton
        icon="i-lucide-plus"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Zoom in"
        @click="canvas.zoomBy(1.25)"
      />
      <UButton
        icon="i-lucide-scan"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Zoom to fit (Z)"
        @click="canvas.fit()"
      />
    </div>
  </div>
</template>
