<script setup lang="ts">
// Markdown editing (and read-only rendering) for descriptions and comments.
// TipTap renders through its schema, so stored markdown never becomes raw HTML;
// images and mentions stay off until uploads and @-mentions exist.
const model = defineModel<string>({ default: '' })
const props = withDefaults(defineProps<{
  placeholder?: string
  editable?: boolean
  autofocus?: boolean
}>(), { editable: true })
const emit = defineEmits<{ blur: [] }>()

const root = useTemplateRef<HTMLElement>('root')

// The editor's own blur fires on toolbar and menu clicks too; only leaving the wrapper counts.
function leave() {
  (document.activeElement as HTMLElement | null)?.blur()
}

function onFocusOut(event: FocusEvent) {
  if (!root.value?.contains(event.relatedTarget as Node | null)) {
    emit('blur')
  }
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
      v-model="model"
      content-type="markdown"
      :editable="props.editable"
      :autofocus="props.autofocus ? 'end' : false"
      :placeholder="props.editable ? props.placeholder : undefined"
      :image="false"
      :mention="false"
      :starter-kit="{ link: { openOnClick: !props.editable, autolink: true } }"
      :ui="{ base: 'text-regular text-default sm:px-0 *:my-2 [&_p]:leading-6' }"
    />
  </div>
</template>
