<script setup lang="ts">
import type { BoardSummary } from '#layers/boards/shared/domain'

defineOptions({ name: 'BoardsPage' })

/** The top-level boards: the workspace's own, then each project's. Nested boards open from their parent. */
const { slug, data: shell } = useCurrentWorkspace()
const { data: boards, isPending } = useBoardsQuery(slug)

useHead({ title: 'Boards' })

const creating = ref(false)
const route = useRoute()
watch(() => route.query.new, (value) => {
  if (value) {
    creating.value = true
    navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
  }
}, { immediate: true })

interface Group { key: string, label: string, boards: BoardSummary[] }
const groups = computed<Group[]>(() => {
  const all = boards.value ?? []
  const workspaceLevel = all.filter(b => b.projectId === null)
  const projectGroups = (shell.value?.projects ?? [])
    .map(p => ({ key: p.id, label: p.name, boards: all.filter(b => b.projectId === p.id) }))
    .filter(g => g.boards.length > 0)
  return [
    ...workspaceLevel.length > 0 ? [{ key: 'workspace', label: 'Workspace', boards: workspaceLevel }] : [],
    ...projectGroups
  ]
})
</script>

<template>
  <UDashboardPanel id="boards">
    <template #header>
      <UDashboardNavbar title="Boards">
        <template #right>
          <UButton
            icon="i-lucide-plus"
            label="New board"
            size="sm"
            @click="creating = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="isPending"
        class="space-y-2 p-4"
      >
        <USkeleton
          v-for="i in 3"
          :key="i"
          class="h-8 w-full"
        />
      </div>
      <UEmpty
        v-else-if="groups.length === 0"
        icon="i-lucide-layout-dashboard"
        title="No boards yet"
        description="Boards are infinite canvases for notes, to-dos and columns, linked with lines. Keep one for the workspace, or one for a project."
        :actions="[{ label: 'New board', icon: 'i-lucide-plus', onClick: () => { creating = true } }]"
        class="m-auto"
      />
      <div
        v-else
        class="mx-auto w-full max-w-3xl space-y-6 py-4"
      >
        <section
          v-for="group in groups"
          :key="group.key"
          :aria-label="group.label"
        >
          <h2 class="pb-2 text-small font-medium text-highlighted">
            {{ group.label }}
          </h2>
          <ul>
            <li
              v-for="board in group.boards"
              :key="board.id"
            >
              <NuxtLink
                :to="`/${slug}/board/${board.id}`"
                class="flex h-8 items-center gap-2 rounded-md px-2 text-small transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-elevated/60"
              >
                <UIcon
                  :name="board.icon ?? 'i-lucide-layout-dashboard'"
                  class="size-4 shrink-0 text-muted"
                />
                <span class="truncate text-highlighted">{{ board.title }}</span>
                <span class="ms-auto shrink-0 text-mini text-dimmed">{{ formatRelativeTime(board.updatedAt) }}</span>
              </NuxtLink>
            </li>
          </ul>
        </section>
      </div>
      <BoardCreateModal
        v-model:open="creating"
        @created="id => navigateTo(`/${slug}/board/${id}`)"
      />
    </template>
  </UDashboardPanel>
</template>
