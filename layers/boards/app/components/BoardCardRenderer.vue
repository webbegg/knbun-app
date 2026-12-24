<script setup lang="ts">
import type { Card } from '#layers/boards/shared/card'
import { CanvasKey } from '#layers/boards/app/engine/controller'
import { CHROMELESS, RESIZABLE } from '#layers/boards/app/utils/card-registry'

/** Picks the component for a card type and draws the shared chrome + hover controls. */
const props = defineProps<{ card: Card }>()
const canvas = inject(CanvasKey)!
const chromeless = computed(() => CHROMELESS.has(props.card.type))
const resizable = computed(() => RESIZABLE.has(props.card.type) && props.card.columnId === null)
const editing = computed(() => canvas.editingId.value === props.card.id)
/**
 * The ⋯ menu (a dropdown) mounts once the card is hovered or selected: mounting 500 of them
 * froze zoom-to-fit on big boards for over a second.
 */
const hovered = ref(false)
const showMenu = computed(() => !editing.value && (hovered.value || canvas.selection.value.has(props.card.id)))
</script>

<template>
  <div
    class="relative"
    :class="chromeless ? '' : 'overflow-hidden rounded-[3px] bg-elevated shadow-[0_1px_2px_rgb(0_0_0/0.10),0_1px_1px_rgb(0_0_0/0.04)] ring-1 ring-default transition-shadow duration-(--kn-dur-quick) ease-snappy group-hover/card:shadow-[0_3px_10px_rgb(0_0_0/0.10)]'"
    @pointerenter="hovered = true"
  >
    <div
      v-if="card.color && !chromeless"
      class="absolute inset-y-0 left-0 w-1"
      :style="{ background: card.color }"
    />
    <BoardNoteCard
      v-if="card.type === 'note'"
      :card="card"
    />
    <BoardTileCard
      v-else-if="card.type === 'board'"
      :card="card"
    />
    <BoardColumnCard
      v-else-if="card.type === 'column'"
      :card="card"
    />
    <BoardTodoCard
      v-else-if="card.type === 'todo'"
      :card="card"
    />
    <!-- Phase 2 D15: a plain tile until the ref card lands, so refs agents add never break the canvas. -->
    <div
      v-else-if="card.type === 'ref'"
      class="flex h-full items-center gap-2 px-3 text-small text-muted"
    >
      <UIcon
        name="i-lucide-link"
        class="size-4 shrink-0"
      />
      Reference
    </div>

    <BoardCardMenu
      v-if="showMenu"
      :card="card"
      class="absolute right-1 top-1 opacity-0 transition-opacity duration-(--kn-dur-quick) ease-snappy group-hover/card:opacity-100 data-[state=open]:opacity-100"
    />
    <div
      v-if="resizable"
      data-resize-handle
      class="absolute bottom-0 right-0 size-3.5 cursor-ew-resize opacity-0 transition-opacity duration-(--kn-dur-quick) ease-snappy group-hover/card:opacity-100"
      @pointerdown="canvas.startResize($event, card)"
    >
      <svg
        viewBox="0 0 10 10"
        class="size-full text-dimmed"
      ><path
        d="M9 3 3 9M9 6 6 9"
        stroke="currentColor"
        stroke-width="1.2"
        fill="none"
      /></svg>
    </div>
  </div>
</template>
