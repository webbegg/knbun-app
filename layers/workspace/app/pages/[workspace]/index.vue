<script setup lang="ts">
const { slug, data: shell } = useCurrentWorkspace()
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar title="Home" />
    </template>

    <template #body>
      <div
        v-if="shell"
        class="mx-auto w-full max-w-2xl space-y-6 py-8"
      >
        <div class="space-y-1">
          <h1 class="text-xl font-semibold text-highlighted">
            {{ shell.workspace.name }}
          </h1>
          <p class="text-muted">
            Press
            <UKbd value="meta" />
            <UKbd value="K" />
            to open the command menu.
          </p>
        </div>

        <div class="space-y-1">
          <p class="text-mini font-medium text-dimmed">
            Your teams
          </p>
          <NuxtLink
            v-for="team in shell.teams.filter(t => !t.archived)"
            :key="team.id"
            :to="`/${slug}/team/${team.key}`"
            class="flex h-11 items-center gap-3 rounded-md px-3 hover:bg-elevated"
          >
            <UIcon
              name="i-lucide-box"
              class="text-dimmed"
            />
            <span class="font-medium text-highlighted">{{ team.name }}</span>
            <span class="text-muted">{{ team.key }}</span>
          </NuxtLink>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
