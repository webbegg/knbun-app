<script setup lang="ts">
/* eslint-disable better-tailwindcss/no-unknown-classes -- board-prose is defined in assets/css/boards.css */
import type { CardOf } from '#layers/boards/shared/card'
import type { Op } from '#layers/boards/shared/ops'
import { noteExtraExtensions, noteStarterKitOptions } from '#layers/boards/shared/note-extensions'
import { CanvasKey } from '#layers/boards/app/engine/controller'
import { isEmptyDoc, renderDoc } from '#layers/boards/app/utils/note-render'
import { basedOn, type DraftBase } from '#layers/boards/app/utils/sync'
import type { EditorSuggestionMenuItem, EditorToolbarItem } from '@nuxt/ui'
import type { Editor, JSONContent } from '@tiptap/core'

/**
 * A note: static HTML while idle, UEditor only while editing.
 * The draft is owned by the editor while it is open, so refetches never clobber it;
 * leaving edit mode saves one update against the rev the draft was taken at: someone else's
 * change that arrived meanwhile conflicts and the text is kept as a copy, never overwritten.
 */
const props = defineProps<{ card: CardOf<'note'> }>()
const canvas = inject(CanvasKey)!

const editing = computed(() => canvas.editingId.value === props.card.id)
const draft = shallowRef<JSONContent | null>(null)
/**
 * The card's rev when the draft was taken; the sync moves it on after each of our own saves.
 * One object for the card's life: a save still in flight when a new draft opens updates it too.
 */
const base: DraftBase = { rev: props.card.rev }
/** Content update stamped with the draft's base rev (see `basedOn`). */
const saveDoc = (id: CardOf<'note'>['id'], doc: JSONContent): Op => basedOn({ _tag: 'update', id, rev: -1, set: { content: { doc } } }, base)
const html = computed(() => renderDoc(props.card.content.doc))

// UEditor adds its own StarterKit: the shared options go through `starterKit`, only the extras
// through `extensions` (same schema as the server's codec).
const extensions = noteExtraExtensions()
const toolbar: EditorToolbarItem[][] = [
  [
    { kind: 'heading', level: 1, icon: 'i-lucide-heading-1', tooltip: { text: 'Heading 1' } },
    { kind: 'heading', level: 2, icon: 'i-lucide-heading-2', tooltip: { text: 'Heading 2' } }
  ],
  [
    { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', tooltip: { text: 'Bold' } },
    { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', tooltip: { text: 'Italic' } },
    { kind: 'mark', mark: 'underline', icon: 'i-lucide-underline', tooltip: { text: 'Underline' } },
    { kind: 'mark', mark: 'strike', icon: 'i-lucide-strikethrough', tooltip: { text: 'Strikethrough' } }
  ],
  [
    { kind: 'bulletList', icon: 'i-lucide-list', tooltip: { text: 'Bullet list' } },
    { kind: 'orderedList', icon: 'i-lucide-list-ordered', tooltip: { text: 'Numbered list' } },
    { kind: 'link', icon: 'i-lucide-link', tooltip: { text: 'Link' } }
  ]
]

// "/" opens a block menu (filtered as you type).
const slashItems: EditorSuggestionMenuItem[][] = [
  [
    { type: 'label', label: 'Text' },
    { kind: 'paragraph', label: 'Text', icon: 'i-lucide-type' },
    { kind: 'heading', level: 1, label: 'Heading 1', icon: 'i-lucide-heading-1' },
    { kind: 'heading', level: 2, label: 'Heading 2', icon: 'i-lucide-heading-2' },
    { kind: 'heading', level: 3, label: 'Heading 3', icon: 'i-lucide-heading-3' }
  ],
  [
    { type: 'label', label: 'Lists' },
    { kind: 'bulletList', label: 'Bullet list', icon: 'i-lucide-list' },
    { kind: 'orderedList', label: 'Numbered list', icon: 'i-lucide-list-ordered' },
    { kind: 'taskList', label: 'Checklist', icon: 'i-lucide-list-checks' }
  ],
  [
    { type: 'label', label: 'Blocks' },
    { kind: 'blockquote', label: 'Quote', icon: 'i-lucide-text-quote' },
    { kind: 'codeBlock', label: 'Code', icon: 'i-lucide-square-code' },
    { kind: 'horizontalRule', label: 'Divider', icon: 'i-lucide-separator-horizontal' }
  ]
]

/**
 * Menus float on the page, not inside the card: the card's rounded chrome clips its content,
 * and on the canvas they'd shrink with the zoom.
 */
const toBody = () => document.body
const floating = { strategy: 'fixed' as const }

const save = () => {
  const doc = draft.value
  draft.value = null
  if (doc === null) return
  const { card } = props
  if (isEmptyDoc(doc)) {
    // An empty note disappears when you leave it (like Milanote).
    if (isEmptyDoc(card.content.doc)) canvas.deleteCards([card.id])
    else canvas.apply([saveDoc(card.id, doc)])
    return
  }
  if (JSON.stringify(doc) !== JSON.stringify(card.content.doc)) {
    canvas.apply([saveDoc(card.id, doc)])
  }
}

watch(editing, (now, was) => {
  if (now) {
    draft.value = props.card.content.doc as JSONContent
    base.rev = props.card.rev
  } else if (was) save()
}, { immediate: true })

onBeforeUnmount(() => {
  if (editing.value) save()
})

// The menus float on the page, outside the canvas: a pan or zoom moves the note under them.
// The selection toolbar re-anchors (TipTap's 'updatePosition'); the slash menu has no such
// hook, so it closes (typing / opens it again).
const editorRef = useTemplateRef<{ editor?: Editor }>('editorRef')
watch(() => canvas.viewport.value, () => {
  const editor = editorRef.value?.editor
  if (!editing.value || !editor || editor.isDestroyed) return
  const { state, view } = editor
  // metas go by the plugin's own key (PluginKeys get a unique suffix: bubbleMenu$, bubbleMenu$1…)
  const plugin = (name: string) => state.plugins.find(p => (p as unknown as { key: string }).key.startsWith(`${name}$`))
  const bubble = plugin('bubbleMenu')
  const slash = plugin('suggestionMenu')
  const tr = state.tr
  if (bubble) tr.setMeta(bubble, 'updatePosition')
  if (slash && (slash.getState(state) as { active?: boolean } | undefined)?.active) tr.setMeta(slash, { exit: true })
  if (bubble || slash) view.dispatch(tr)
}, { flush: 'post' }) // after the canvas transform is in the DOM

const onEditorKeydown = (e: KeyboardEvent) => {
  // While the slash menu is open it takes Escape itself (closes the menu, keeps editing).
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    canvas.startEditing(null)
  }
}
</script>

<template>
  <div
    data-note
    class="min-h-11 px-4 py-3"
    :data-editing="editing || undefined"
  >
    <!-- The wrapper keeps Vue's anchors stable when the bubble menu moves its own DOM. -->
    <!-- UEditor doesn't pass listeners to its root: keys are caught on this wrapper -->
    <div
      v-if="editing"
      @keydown.capture="onEditorKeydown"
    >
      <UEditor
        ref="editorRef"
        v-slot="{ editor }"
        v-model="draft"
        data-editor
        content-type="json"
        :extensions="extensions"
        :starter-kit="noteStarterKitOptions"
        :image="false"
        :mention="false"
        placeholder="Start typing…"
        autofocus="end"
        :ui="{ base: 'board-prose outline-none sm:px-0', content: 'relative' }"
      >
        <UEditorToolbar
          :editor="editor"
          :items="toolbar"
          layout="bubble"
          :append-to="toBody"
          :options="floating"
        />
        <UEditorSuggestionMenu
          :editor="editor"
          :items="slashItems"
          :append-to="toBody"
          :options="floating"
          :ui="{ content: 'max-h-72' }"
        />
      </UEditor>
    </div>
    <!-- eslint-disable vue/no-v-html -- HTML is generated from the TipTap schema, never raw user HTML -->
    <div
      v-else
      class="board-prose"
      data-note-static
      v-html="html"
    />
    <!-- eslint-enable vue/no-v-html -->
  </div>
</template>
