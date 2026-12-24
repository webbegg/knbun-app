<script setup lang="ts">
import { BOARDS_ICON } from '#layers/boards/app/utils/board-commands'

/** The project page's Boards section (S7): the project's top-level boards and "New board". */
const props = defineProps<{ projectId: string }>()
const { slug } = useCurrentWorkspace()
const { data: boards, isPending } = useBoardsQuery(slug, () => props.projectId)
const creating = ref(false)
</script>

<template>
  <section aria-label="Boards">
    <div class="flex items-center justify-between pb-2">
      <h2 class="text-small font-medium text-highlighted">
        Boards
      </h2>
      <UButton
        icon="i-lucide-square-plus"
        label="New board"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="creating = true"
      />
    </div>
    <USkeleton
      v-if="isPending"
      class="h-8 w-full"
    />
    <p
      v-else-if="(boards ?? []).length === 0"
      class="text-small text-muted"
    >
      No boards yet: sketch the project on a canvas of notes, to-dos and columns.
    </p>
    <ul v-else>
      <li
        v-for="board in boards"
        :key="board.id"
      >
        <NuxtLink
          :to="`/${slug}/board/${board.id}`"
          class="flex h-8 items-center gap-2 rounded-md px-2 text-small transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-elevated/60"
        >
          <UIcon
            :name="board.icon ?? BOARDS_ICON"
            class="size-4 shrink-0 text-muted"
          />
          <span class="truncate text-highlighted">{{ board.title }}</span>
          <span class="ms-auto shrink-0 text-mini text-dimmed">{{ formatRelativeTime(board.updatedAt) }}</span>
        </NuxtLink>
      </li>
    </ul>
    <BoardCreateModal
      v-model:open="creating"
      :project-id="projectId"
      @created="id => navigateTo(`/${slug}/board/${id}`)"
    />
  </section>
</template>
