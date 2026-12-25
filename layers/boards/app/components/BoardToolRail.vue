<script setup lang="ts">
import type { CardType } from '#layers/boards/shared/card'
import { CARD_DRAG_TYPE } from '#layers/boards/app/utils/card-registry'

const emit = defineEmits<{ create: [type: CardType], reference: [] }>()

interface RailItem {
  readonly type: CardType
  readonly label: string
  readonly icon: string
}

const items: ReadonlyArray<RailItem> = [
  { type: 'note', label: 'Note', icon: 'i-lucide-sticky-note' },
  { type: 'board', label: 'Board', icon: 'i-lucide-layout-dashboard' },
  { type: 'column', label: 'Column', icon: 'i-lucide-columns-2' },
  { type: 'todo', label: 'To-do', icon: 'i-lucide-list-checks' },
  { type: 'line', label: 'Line', icon: 'i-lucide-move-up-right' }
]

const onDragStart = (e: DragEvent, item: RailItem) => {
  e.dataTransfer?.setData(CARD_DRAG_TYPE, item.type)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
}
</script>

<template>
  <nav
    aria-label="Add cards"
    class="z-10 flex w-[72px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-default bg-elevated/80 py-3 backdrop-blur"
  >
    <button
      v-for="item in items"
      :key="item.type"
      type="button"
      draggable="true"
      :data-rail="item.type"
      class="group flex w-[60px] cursor-grab flex-col items-center gap-1 rounded-lg py-2 text-muted transition duration-(--kn-dur-quick) ease-snappy hover:bg-accented/50 hover:text-highlighted active:cursor-grabbing"
      :title="`Drag to add a ${item.label.toLowerCase()}, or click to place it in the middle`"
      @click="($event.currentTarget as HTMLElement).blur(); emit('create', item.type)"
      @dragstart="onDragStart($event, item)"
    >
      <span class="flex size-9 items-center justify-center rounded-md bg-default shadow-xs ring ring-default transition duration-(--kn-dur-quick) ease-snappy group-hover:-translate-y-0.5 group-hover:shadow-sm">
        <UIcon
          :name="item.icon"
          class="size-[18px]"
        />
      </span>
      <span class="text-micro font-medium">{{ item.label }}</span>
    </button>
    <!-- A reference needs its target first, so it is picked from a search rather than dragged (phase 2 S8). -->
    <button
      type="button"
      data-rail="ref"
      class="group flex w-[60px] flex-col items-center gap-1 rounded-lg py-2 text-muted transition duration-(--kn-dur-quick) ease-snappy hover:bg-accented/50 hover:text-highlighted"
      title="Add a reference to an issue, document or idea"
      @click="($event.currentTarget as HTMLElement).blur(); emit('reference')"
    >
      <span class="flex size-9 items-center justify-center rounded-md bg-default shadow-xs ring ring-default transition duration-(--kn-dur-quick) ease-snappy group-hover:-translate-y-0.5 group-hover:shadow-sm">
        <UIcon
          name="i-lucide-link"
          class="size-[18px]"
        />
      </span>
      <span class="text-micro font-medium">Reference</span>
    </button>
  </nav>
</template>
