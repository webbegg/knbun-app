<script setup lang="ts">
import type { CardOf, TodoItem } from '#layers/boards/shared/card'
import { CanvasKey } from '#layers/boards/app/engine/controller'

/** A to-do list: Enter adds an item, Backspace on an empty item removes it (S3). */
const props = defineProps<{ card: CardOf<'todo'> }>()
const canvas = inject(CanvasKey)!
const root = useTemplateRef<HTMLDivElement>('root')
const titleInput = useTemplateRef<HTMLInputElement>('titleInput')
useFocusWhen(titleInput, () => canvas.editingId.value === props.card.id)

/** The freshest copy of this card (props lag one render behind optimistic ops). */
const latest = () => (canvas.cardMap.value.get(props.card.id) as CardOf<'todo'> | undefined) ?? props.card
const save = (patch: Partial<CardOf<'todo'>['content']>) => {
  const card = latest()
  canvas.apply([{ _tag: 'update', id: card.id, rev: card.rev, set: { content: { ...card.content, ...patch } } }])
}

/**
 * Zoomed far out the list draws as plain text at the same size (no inputs: 1500 textareas
 * stalled big boards); hovering, selecting or editing it brings the controls back.
 */
const hovered = ref(false)
const focused = ref(false)
const live = computed(() => canvas.detailed.value || hovered.value || focused.value || canvas.editingId.value === props.card.id || canvas.selection.value.has(props.card.id))

const newItem = (): TodoItem => ({ id: Math.random().toString(36).slice(2, 10), text: '', done: false })
const items = computed(() => props.card.content.items)
const done = computed(() => items.value.filter(i => i.done).length)

/**
 * Focuses item `index` as soon as it is rendered: a new item shows up a render after the op
 * (props lag), and keys typed meanwhile would land on the board (and fire its shortcuts).
 */
const pendingFocus = ref<number | null>(null)
const tryFocus = () => {
  if (pendingFocus.value === null) return
  const el = root.value?.querySelectorAll<HTMLTextAreaElement>('[data-todo-text]')[pendingFocus.value]
  if (!el) return
  pendingFocus.value = null
  el.focus()
}
watch(items, tryFocus, { flush: 'post' })
const focusItem = (index: number) => {
  pendingFocus.value = index
  void nextTick(tryFocus)
}

const setItem = (index: number, patch: Partial<TodoItem>) => {
  const next = latest().content.items.map((item, i) => (i === index ? { ...item, ...patch } : item))
  save({ items: next })
}
/** Keeps the CSS mirror in step while typing (the saved text updates it on change). */
const mirror = (e: Event) => {
  const el = e.target as HTMLTextAreaElement
  el.parentElement!.dataset.value = el.value
}
const onText = (index: number, e: Event) => {
  // a textarea keeps pasted newlines: items are single paragraphs
  const text = (e.target as HTMLTextAreaElement).value.replace(/\s*\n\s*/g, ' ')
  if (text !== latest().content.items[index]?.text) setItem(index, { text })
}
const addAfter = (index: number) => {
  const next = [...latest().content.items]
  next.splice(index + 1, 0, newItem())
  save({ items: next })
  focusItem(index + 1)
}
const removeIfEmpty = (index: number, e: KeyboardEvent) => {
  if ((e.target as HTMLInputElement).value !== '' || items.value.length === 0) return
  e.preventDefault()
  save({ items: latest().content.items.filter((_, i) => i !== index) })
  focusItem(Math.max(0, index - 1))
}
const onTitle = (e: Event) => {
  const title = (e.target as HTMLInputElement).value
  if (title !== latest().content.title) save({ title })
}
const addFirst = () => {
  const current = latest().content.items
  save({ items: [...current, newItem()] })
  focusItem(current.length)
}
</script>

<template>
  <div
    ref="root"
    data-todo
    :data-simplified="live ? undefined : ''"
    class="px-3.5 py-3"
    @pointerenter="hovered = true"
    @pointerleave="hovered = false"
    @focusin="focused = true"
    @focusout="focused = false"
  >
    <div class="mb-1.5 flex items-center gap-2">
      <input
        v-if="live"
        ref="titleInput"
        :value="card.content.title"
        aria-label="To-do list title"
        placeholder="To-do list"
        class="min-w-0 flex-1 bg-transparent text-sm font-semibold text-highlighted outline-none placeholder:text-dimmed"
        @change="onTitle"
        @blur="canvas.startEditing(null)"
        @keydown.enter="onTitle($event); items.length ? focusItem(0) : addFirst()"
      >
      <div
        v-else
        class="min-w-0 flex-1 truncate text-sm font-semibold"
        :class="card.content.title ? 'text-highlighted' : 'text-dimmed'"
      >
        {{ card.content.title || 'To-do list' }}
      </div>
      <span
        v-if="items.length"
        class="text-[11px] tabular-nums text-dimmed"
      >{{ done }}/{{ items.length }}</span>
    </div>
    <ul class="flex flex-col gap-0.5">
      <li
        v-for="(item, i) in items"
        :key="item.id"
        data-todo-item
        class="flex items-start gap-2"
      >
        <template v-if="live">
          <!-- A native checkbox styled like UCheckbox: 1500 of those mounted far too slowly on big boards. -->
          <span class="relative mt-[3px] flex size-4 shrink-0">
            <input
              type="checkbox"
              class="peer size-4 cursor-pointer appearance-none rounded-sm ring ring-accented ring-inset checked:bg-primary checked:ring-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :checked="item.done"
              :aria-label="item.text || 'To-do item'"
              @pointerdown.stop
              @change="setItem(i, { done: ($event.target as HTMLInputElement).checked })"
            >
            <!-- lucide "check", inline: an icon component per item costs too much at this count -->
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 hidden size-4 p-0.5 text-inverted peer-checked:block"
              fill="none"
              stroke="currentColor"
              stroke-width="3"
              stroke-linecap="round"
              stroke-linejoin="round"
            ><path d="M20 6 9 17l-5-5" /></svg>
          </span>
          <!--
            U10: wraps long items (Enter still adds the next item, never a newline). Grows with
            its text through a CSS mirror (no per-item JS measuring: 1500 of those froze big boards).
          -->
          <div
            class="grid min-w-0 flex-1 text-sm leading-5 after:invisible after:py-0.5 after:whitespace-pre-wrap after:content-[attr(data-value)_'_'] after:[grid-area:1/1] after:[overflow-wrap:anywhere]"
            :data-value="item.text"
          >
            <textarea
              :value="item.text"
              data-todo-text
              placeholder="Add an item"
              rows="1"
              class="w-full resize-none overflow-hidden bg-transparent p-0 py-0.5 text-default outline-none [grid-area:1/1] [overflow-wrap:anywhere] placeholder:text-dimmed"
              :class="item.done ? 'text-dimmed line-through' : ''"
              @input="mirror"
              @change="onText(i, $event)"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur(); addAfter(i)"
              @keydown.backspace="removeIfEmpty(i, $event)"
            />
          </div>
        </template>
        <!-- Simplified: the least DOM that draws the same box (layout, not script, is the cost here). -->
        <template v-else>
          <span
            class="mt-[3px] size-4 shrink-0 rounded-sm border"
            :class="item.done ? 'border-primary bg-primary' : 'border-accented'"
          />
          <div
            class="min-w-0 flex-1 py-0.5 text-sm leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]"
            :class="item.text ? (item.done ? 'text-dimmed line-through' : 'text-default') : 'text-dimmed'"
          >
            {{ item.text || 'Add an item' }}
          </div>
        </template>
      </li>
    </ul>
    <button
      type="button"
      data-todo-add
      class="mt-1 flex items-center gap-1.5 text-xs text-dimmed hover:text-muted"
      @pointerdown.stop
      @click="addFirst"
    >
      <!-- lucide "plus", inline (see the check icon) -->
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        class="size-3.5"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      ><path d="M5 12h14M12 5v14" /></svg> Add item
    </button>
  </div>
</template>
