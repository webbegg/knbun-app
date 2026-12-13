<script setup lang="ts">
import { Option, Schema } from 'effect'
import { RepoUrl } from '#layers/projects/shared/projects'

/** The project's git remote: shown as a pill, edited in a popover. Empty clears it. */
const props = defineProps<{ repoUrl: string | null }>()
const emit = defineEmits<{ 'update:repoUrl': [value: string | null] }>()

const open = ref(false)
const draft = ref('')
watch(open, (isOpen) => {
  if (isOpen) {
    draft.value = props.repoUrl ?? ''
  }
})

const isRepoUrl = (value: string) => Option.isSome(Schema.decodeUnknownOption(RepoUrl)(value))
const trimmed = computed(() => draft.value.trim())
const invalid = computed(() => trimmed.value !== '' && !isRepoUrl(trimmed.value))
/** "github.com/acme/app" from any of the accepted forms. */
const label = computed(() => props.repoUrl
  ?.replace(/^(?:https:\/\/|ssh:\/\/(?:git@)?|git@)/, '')
  .replace(/^([^/:]+):(?!\d)/, '$1/')
  .replace(/\.git$/, '') ?? 'Repository')

function submit() {
  if (invalid.value) {
    return
  }
  const value = trimmed.value || null
  if (value !== props.repoUrl) {
    emit('update:repoUrl', value)
  }
  open.value = false
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start' }"
  >
    <UButton
      color="neutral"
      variant="outline"
      size="xs"
      icon="i-lucide-git-branch"
      :label="label"
      aria-label="Repository"
      class="max-w-64 rounded-full text-mini"
      :class="!repoUrl && 'text-dimmed'"
    />
    <template #content>
      <form
        class="w-80 space-y-2 p-2"
        @submit.prevent="submit"
      >
        <UFormField
          :error="invalid ? 'Use a git URL like https://github.com/acme/app or git@github.com:acme/app.git' : undefined"
        >
          <UInput
            v-model="draft"
            size="sm"
            class="w-full"
            placeholder="https://github.com/acme/app"
            aria-label="Repository URL"
            autofocus
          />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton
            v-if="repoUrl"
            color="neutral"
            variant="ghost"
            size="sm"
            label="Clear"
            @click="draft = ''; submit()"
          />
          <UButton
            type="submit"
            size="sm"
            label="Save"
            :disabled="invalid"
          />
        </div>
      </form>
    </template>
  </UPopover>
</template>
