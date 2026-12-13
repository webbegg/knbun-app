<script setup lang="ts">
import type { EditorSuggestionMenuItem, EditorToolbarItem } from '@nuxt/ui'

/**
 * A document's Markdown body, edited like a Notion page: a toolbar on selection, a "/" menu
 * for blocks and a drag handle to move them. Only what Markdown can hold (no underline,
 * alignment, task lists, images or mentions), so agents read and write the same text over MCP.
 * `blur` fires once focus leaves the editor and its menus.
 */
const model = defineModel<string>({ default: '' })
defineProps<{ placeholder?: string }>()
const emit = defineEmits<{ blur: [] }>()

const toolbar: EditorToolbarItem[][] = [
  [
    { kind: 'heading', level: 1, icon: 'i-lucide-heading-1', tooltip: { text: 'Heading 1' } },
    { kind: 'heading', level: 2, icon: 'i-lucide-heading-2', tooltip: { text: 'Heading 2' } },
    { kind: 'heading', level: 3, icon: 'i-lucide-heading-3', tooltip: { text: 'Heading 3' } }
  ],
  [
    { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', tooltip: { text: 'Bold' } },
    { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', tooltip: { text: 'Italic' } },
    { kind: 'mark', mark: 'strike', icon: 'i-lucide-strikethrough', tooltip: { text: 'Strikethrough' } },
    { kind: 'mark', mark: 'code', icon: 'i-lucide-code', tooltip: { text: 'Code' } },
    { kind: 'link', icon: 'i-lucide-link', tooltip: { text: 'Link' } }
  ],
  [
    { kind: 'bulletList', icon: 'i-lucide-list', tooltip: { text: 'Bullet list' } },
    { kind: 'orderedList', icon: 'i-lucide-list-ordered', tooltip: { text: 'Numbered list' } },
    { kind: 'blockquote', icon: 'i-lucide-text-quote', tooltip: { text: 'Quote' } }
  ]
]

const blocks: EditorSuggestionMenuItem[][] = [
  [
    { type: 'label', label: 'Text' },
    { kind: 'paragraph', label: 'Text', icon: 'i-lucide-type' },
    { kind: 'heading', level: 1, label: 'Heading 1', icon: 'i-lucide-heading-1' },
    { kind: 'heading', level: 2, label: 'Heading 2', icon: 'i-lucide-heading-2' },
    { kind: 'heading', level: 3, label: 'Heading 3', icon: 'i-lucide-heading-3' }
  ],
  [
    { type: 'label', label: 'Blocks' },
    { kind: 'bulletList', label: 'Bullet list', icon: 'i-lucide-list' },
    { kind: 'orderedList', label: 'Numbered list', icon: 'i-lucide-list-ordered' },
    { kind: 'blockquote', label: 'Quote', icon: 'i-lucide-text-quote' },
    { kind: 'codeBlock', label: 'Code block', icon: 'i-lucide-square-code' },
    { kind: 'horizontalRule', label: 'Divider', icon: 'i-lucide-separator-horizontal' }
  ]
]

/** Only over a text selection while editing; it would linger over the page after leaving. */
const onSelection = ({ view, state }: { view: { hasFocus: () => boolean }, state: { selection: { empty: boolean } } }) =>
  view.hasFocus() && !state.selection.empty

const root = useTemplateRef<HTMLElement>('root')

/**
 * The toolbar and the "/" menu render outside the editor, so moving into them must not
 * count as leaving. Checked after focus has settled.
 */
function onFocusOut() {
  setTimeout(() => {
    const active = document.activeElement
    const inside = root.value?.contains(active) || active?.closest('[data-slot="content"], [role="menu"], [role="listbox"]')
    if (!inside) {
      emit('blur')
    }
  }, 0)
}

function leave() {
  (document.activeElement as HTMLElement | null)?.blur()
}
</script>

<template>
  <!-- Esc leaves the editor, so the next Esc reaches the page shortcuts. -->
  <div
    ref="root"
    @focusout="onFocusOut"
    @keydown.esc.stop="leave"
  >
    <UEditor
      v-slot="{ editor }"
      v-model="model"
      content-type="markdown"
      :placeholder="placeholder ?? 'Write, or type / for blocks…'"
      :image="false"
      :mention="false"
      :starter-kit="{ link: { openOnClick: false, autolink: true }, underline: false }"
      :ui="{ base: 'text-regular text-default sm:px-8 *:my-2 [&_p]:leading-6' }"
    >
      <UEditorToolbar
        :editor="editor"
        :items="toolbar"
        layout="bubble"
        :should-show="onSelection"
      />
      <UEditorSuggestionMenu
        :editor="editor"
        :items="blocks"
      />
      <UEditorDragHandle :editor="editor" />
    </UEditor>
  </div>
</template>
