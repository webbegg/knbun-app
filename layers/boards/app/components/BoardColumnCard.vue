<script setup lang="ts">
import type { CardOf } from '#layers/boards/shared/card'
import { byOrder } from '#layers/boards/shared/order'
import { CanvasKey } from '#layers/boards/app/engine/controller'

/** A column: a vertical stack ordered by fractional keys, with a black insertion line (S3). */
const props = defineProps<{ card: CardOf<'column'> }>()
const canvas = inject(CanvasKey)!

const children = computed(() => canvas.model.cards.value.filter(c => c.columnId === props.card.id).sort(byOrder))
const insertAt = computed(() => {
  const t = canvas.drag.value?.target
  return t && t.kind === 'column' && t.id === props.card.id ? t.index : -1
})
const collapsed = computed(() => props.card.content.collapsed)

const update = (content: Partial<CardOf<'column'>['content']>) =>
  canvas.apply([{ _tag: 'update', id: props.card.id, rev: props.card.rev, set: { content: { ...props.card.content, ...content } } }])

const title = ref(props.card.content.title)
const titleInput = useTemplateRef<HTMLInputElement>('titleInput')
useFocusWhen(titleInput, () => canvas.editingId.value === props.card.id)
watch(() => props.card.content.title, (t) => {
  title.value = t
})
const commitTitle = () => {
  if (title.value !== props.card.content.title) update({ title: title.value })
  canvas.startEditing(null)
}
</script>

<template>
  <div
    data-column
    data-drop-kind="column"
    :data-drop-id="card.id"
    :data-collapsed="collapsed || undefined"
    class="flex flex-col rounded-[4px] bg-accented/60 p-2 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.03)] transition-colors duration-(--kn-dur-quick) ease-snappy"
    :class="insertAt >= 0 ? 'bg-accented' : ''"
  >
    <!-- pr-7 keeps the collapse button clear of the hover ⋯ menu -->
    <div class="mb-1.5 flex items-center gap-1 pl-1 pr-7">
      <input
        ref="titleInput"
        v-model="title"
        aria-label="Column title"
        placeholder="Untitled column"
        class="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-highlighted outline-none placeholder:text-dimmed"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
        @blur="commitTitle"
      >
      <span
        v-if="collapsed"
        class="text-xs tabular-nums text-dimmed"
      >{{ children.length }}</span>
      <UButton
        data-column-collapse
        :icon="collapsed ? 'i-lucide-plus' : 'i-lucide-minus'"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="collapsed ? 'Expand column' : 'Collapse column'"
        @pointerdown.stop
        @click="update({ collapsed: !collapsed })"
      />
    </div>

    <div
      v-if="!collapsed"
      class="flex min-h-16 flex-col gap-2"
    >
      <template
        v-for="(child, i) in children"
        :key="child.id"
      >
        <div
          v-if="insertAt === i"
          data-insertion-line
          class="-my-1 h-0.5 rounded-full bg-inverted"
        />
        <BoardCanvasItem
          :card="child"
          :floating="false"
        >
          <BoardCardRenderer :card="child" />
        </BoardCanvasItem>
      </template>
      <div
        v-if="insertAt === children.length"
        data-insertion-line
        class="-my-1 h-0.5 rounded-full bg-inverted"
      />
      <p
        v-if="children.length === 0 && insertAt < 0"
        class="py-4 text-center text-xs text-dimmed"
      >
        Drag cards here
      </p>
    </div>
  </div>
</template>
