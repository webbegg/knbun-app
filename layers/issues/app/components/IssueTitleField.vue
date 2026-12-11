<script setup lang="ts">
import { TITLE_MAX } from '#layers/issues/shared/domain'

// Click-to-edit title. Enter or blur saves; Esc or an empty title reverts.
const props = withDefaults(defineProps<{ title: string, label?: string, maxlength?: number }>(), { label: 'Issue title', maxlength: TITLE_MAX })
const emit = defineEmits<{ save: [title: string] }>()

const draft = ref(props.title)
watch(() => props.title, (title) => {
  draft.value = title
})

function commit() {
  const title = draft.value.trim()
  if (title && title !== props.title) {
    emit('save', title)
  } else {
    draft.value = props.title
  }
}

function revert(event: KeyboardEvent) {
  draft.value = props.title
  ;(event.target as HTMLElement).blur()
}
</script>

<template>
  <UTextarea
    v-model="draft"
    :aria-label="label"
    :placeholder="label"
    variant="none"
    autoresize
    :rows="1"
    :maxlength="maxlength"
    :ui="{ base: 'p-0 text-2xl md:text-2xl font-semibold text-highlighted resize-none' }"
    class="w-full"
    @keydown.enter.prevent="($event.target as HTMLElement).blur()"
    @keydown.esc.stop="revert"
    @blur="commit"
  />
</template>
