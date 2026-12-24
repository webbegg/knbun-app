<script setup lang="ts">
import type { CardOf } from '#layers/boards/shared/card'
import { CanvasKey } from '#layers/boards/app/engine/controller'

/** A board tile: drop cards on it to move them inside; double-click opens it (S1). */
const props = defineProps<{ card: CardOf<'board'> }>()
const canvas = inject(CanvasKey)!
const isTarget = computed(() => {
  const t = canvas.drag.value?.target
  return !!t && t.kind === 'board' && t.id === props.card.id
})
const editing = computed(() => canvas.editingId.value === props.card.id)
const draft = ref('')
const input = useTemplateRef<HTMLInputElement>('input')
useFocusWhen(input, () => editing.value)
watch(editing, (now) => {
  if (now) draft.value = props.card.content.title === 'New board' ? '' : props.card.content.title
}, { immediate: true })
const commit = () => {
  const title = draft.value.trim() || props.card.content.title
  canvas.startEditing(null)
  if (title !== props.card.content.title) {
    canvas.apply([{ _tag: 'update', id: props.card.id, rev: props.card.rev, set: { content: { ...props.card.content, title } } }])
  }
}
</script>

<template>
  <div
    data-board-tile
    data-drop-kind="board"
    :data-drop-id="card.id"
    class="flex w-full flex-col items-center gap-1.5 py-1"
  >
    <div
      class="flex size-[86px] items-center justify-center rounded-[10px] shadow-[0_2px_6px_rgb(0_0_0/0.18)] transition duration-(--kn-dur-quick) ease-snappy"
      :class="[card.color ? 'text-white' : 'bg-inverted text-inverted', isTarget ? 'scale-110 ring-4 ring-primary/50' : 'group-hover/card:-translate-y-0.5']"
      :style="card.color ? { background: card.color } : undefined"
    >
      <UIcon
        :name="card.content.icon ?? 'i-lucide-layout-dashboard'"
        class="size-9 opacity-90"
      />
    </div>
    <input
      v-if="editing"
      ref="input"
      v-model="draft"
      aria-label="Board title"
      placeholder="Board name"
      class="w-full rounded bg-elevated px-1 text-center text-[13px] font-medium outline-none ring-2 ring-primary"
      @keydown.enter="commit"
      @keydown.esc="commit"
      @blur="commit"
    >
    <span
      v-else
      class="line-clamp-2 w-full text-center text-[13px] leading-tight font-medium text-highlighted"
    >{{ card.content.title }}</span>
  </div>
</template>
