<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

// App shell for /:workspace/**: sidebar + command palette around the child page.
const { slug, data: shell, error } = useCurrentWorkspace()

const collapsed = ref(false)
const paletteOpen = ref(false)

watch(shell, (value) => {
  if (value) {
    lastWorkspace.set(value.workspace.slug)
  }
})

useHead({ title: () => shell.value?.workspace.name ?? 'knbun' })

useWorkspaceCommands(shell, collapsed)

const { needsVerification } = useEmailVerification()

const mainLinks = useSidebarLinks(slug)

// Archived teams stay reachable by link and from the teams settings, not the sidebar.
const teamLinks = computed<NavigationMenuItem[]>(() => (shell.value?.teams ?? []).filter(team => !team.archived).map(team => ({
  label: team.name,
  icon: 'i-lucide-box',
  type: 'trigger',
  defaultOpen: true,
  children: [
    { label: 'Issues', icon: 'i-lucide-layers', to: `/${slug.value}/team/${team.key}` }
  ]
})))
</script>

<template>
  <div
    v-if="error"
    class="flex min-h-svh items-center justify-center bg-canvas"
  >
    <div class="space-y-3 text-center">
      <p class="font-medium text-highlighted">
        Workspace not found
      </p>
      <p class="text-muted">
        It doesn't exist, or you're not a member.
      </p>
      <UButton
        to="/"
        color="neutral"
        variant="subtle"
        label="Go to my workspaces"
      />
    </div>
  </div>

  <UDashboardGroup
    v-else
    storage="local"
    storage-key="knbun-shell"
    unit="px"
  >
    <UDashboardSidebar
      id="sidebar"
      v-model:collapsed="collapsed"
      collapsible
      resizable
      :min-size="200"
      :default-size="244"
      :max-size="360"
      :collapsed-size="56"
    >
      <template #header="{ collapsed: isCollapsed }">
        <div
          v-if="shell"
          class="flex w-full items-center gap-1"
        >
          <WorkspaceMenu
            :workspace="shell.workspace"
            :collapsed="isCollapsed"
          />
          <UTooltip
            v-if="!isCollapsed"
            text="Search"
            :kbds="['meta', 'K']"
          >
            <UButton
              icon="i-lucide-search"
              color="neutral"
              variant="ghost"
              aria-label="Search"
              @click="paletteOpen = true"
            />
          </UTooltip>
        </div>
        <USkeleton
          v-else
          class="h-7 w-full"
        />
      </template>

      <template #default="{ collapsed: isCollapsed }">
        <UNavigationMenu
          :collapsed="isCollapsed"
          :items="mainLinks"
          orientation="vertical"
          tooltip
        />

        <div
          v-if="!isCollapsed"
          class="mt-4 flex items-center justify-between pb-1 pl-2.5"
        >
          <p class="text-mini font-medium text-dimmed">
            Your teams
          </p>
          <UTooltip text="All teams">
            <UButton
              :to="`/${slug}/settings/teams`"
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="All teams"
              class="text-dimmed"
            />
          </UTooltip>
        </div>
        <UNavigationMenu
          :collapsed="isCollapsed"
          :items="teamLinks"
          orientation="vertical"
          tooltip
          popover
        />
      </template>

      <template #footer="{ collapsed: isCollapsed }">
        <div class="flex w-full min-w-0 flex-col gap-2">
          <VerifyEmailNotice
            v-if="needsVerification && !isCollapsed"
            compact
          />
          <UserMenu :collapsed="isCollapsed" />
        </div>
      </template>
    </UDashboardSidebar>

    <KnCommandPalette
      v-model:open="paletteOpen"
      :memory-key="`knbun:palette-query:${slug}`"
    />
    <KnShortcutHelp />
    <KnNextKeys />

    <NuxtPage v-if="shell" />
    <UDashboardPanel
      v-else
      id="loading"
    >
      <template #body>
        <div class="space-y-2">
          <USkeleton
            v-for="i in 6"
            :key="i"
            class="h-9 w-full"
          />
        </div>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
