<script setup lang="ts">
import type { CardOf } from '#layers/boards/shared/card'

/**
 * Boards › its project (when it has one) › every board down to the open one, which can be
 * renamed in place. The parent boards are drop targets: hold dragged cards over one to open it.
 */
const props = defineProps<{
  slug: string
  path: ReadonlyArray<CardOf<'board'>>
  project?: { id: string, name: string }
}>()
const emit = defineEmits<{ rename: [title: string] }>()

const current = computed(() => props.path.at(-1))
const editing = ref(false)
const draft = ref('')
const startRename = () => {
  if (!current.value) return
  draft.value = current.value.content.title
  editing.value = true
}
const commit = () => {
  if (!editing.value) return
  editing.value = false
  const title = draft.value.trim()
  if (title) emit('rename', title)
}
</script>

<template>
  <nav
    aria-label="Breadcrumb"
    class="flex min-w-0 items-center gap-1.5 text-small"
  >
    <NuxtLink
      :to="`/${slug}/boards`"
      class="shrink-0 text-muted hover:text-highlighted"
    >
      Boards
    </NuxtLink>
    <template v-if="project">
      <UIcon
        name="i-lucide-chevron-right"
        class="size-3.5 shrink-0 text-dimmed max-sm:hidden"
      />
      <NuxtLink
        :to="`/${slug}/project/${project.id}`"
        class="max-w-40 truncate text-muted hover:text-highlighted max-sm:hidden"
      >
        {{ project.name }}
      </NuxtLink>
    </template>
    <template
      v-for="(crumb, i) in path"
      :key="crumb.id"
    >
      <UIcon
        name="i-lucide-chevron-right"
        class="size-3.5 shrink-0 text-dimmed"
        :class="i < path.length - 1 ? 'max-sm:hidden' : ''"
      />
      <NuxtLink
        v-if="i < path.length - 1"
        :to="`/${slug}/board/${crumb.id}`"
        data-breadcrumb
        data-drop-kind="breadcrumb"
        :data-drop-id="crumb.id"
        class="max-w-40 truncate rounded px-1 text-muted hover:text-highlighted max-sm:hidden"
      >
        {{ crumb.content.title }}
      </NuxtLink>
      <template v-else>
        <input
          v-if="editing"
          v-model="draft"
          aria-label="Board title"
          class="w-48 rounded bg-elevated px-1.5 py-0.5 text-highlighted outline-none ring-2 ring-primary"
          autofocus
          @keydown.enter="commit"
          @keydown.esc="editing = false"
          @blur="commit"
        >
        <button
          v-else
          type="button"
          data-breadcrumb-current
          class="min-w-0 max-w-56 truncate rounded px-1 text-highlighted hover:bg-elevated"
          title="Rename board"
          aria-current="page"
          @click="startRename"
        >
          {{ crumb.content.title }}
        </button>
      </template>
    </template>
  </nav>
</template>
