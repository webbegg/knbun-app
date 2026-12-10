<script setup lang="ts">
import { DESCRIPTION_MAX } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'

// The description saves itself: a second after typing stops, and when focus leaves.
const props = defineProps<{ issue: Issue }>()
const { update } = useIssueContext()

const draft = ref(props.issue.description)
const editing = ref(false)

// Take server or cache changes only while the user is not typing over them.
watch(() => props.issue.description, (description) => {
  if (!editing.value) {
    draft.value = description
  }
})

const normalized = () => draft.value.trim()

function save() {
  if (normalized() !== props.issue.description.trim() && normalized().length <= DESCRIPTION_MAX) {
    update([props.issue], { description: normalized() })
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
watch(draft, () => {
  if (editing.value) {
    clearTimeout(timer)
    timer = setTimeout(save, 1000)
  }
})

function onBlur() {
  clearTimeout(timer)
  save()
  editing.value = false
}

onBeforeUnmount(() => {
  clearTimeout(timer)
  save()
})

const tooLong = computed(() => normalized().length > DESCRIPTION_MAX)
</script>

<template>
  <div @focusin="editing = true">
    <IssueMarkdownEditor
      v-model="draft"
      placeholder="Add description…"
      class="min-h-16"
      @blur="onBlur"
    />
    <p
      v-if="tooLong"
      class="mt-1 text-mini text-error"
    >
      Descriptions are limited to {{ DESCRIPTION_MAX.toLocaleString('en-US') }} characters; this one won't be saved until it's shorter.
    </p>
  </div>
</template>
