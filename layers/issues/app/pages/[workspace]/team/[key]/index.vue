<script setup lang="ts">
// Team issues view. This slice renders the team's workflow as empty status
// groups; issues arrive with the issues layer.
const route = useRoute()
const { data: shell } = useCurrentWorkspace()

const team = computed(() => shell.value?.teams.find(t => t.key === route.params.key))
</script>

<template>
  <UDashboardPanel id="team-issues">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <span class="text-muted">{{ team?.name ?? route.params.key }}</span>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3 text-dimmed"
          />
          <span class="text-highlighted">Issues</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p
        v-if="!team"
        class="py-12 text-center text-muted"
      >
        Team not found.
      </p>

      <div
        v-else
        class="-mx-4 -my-4 sm:-mx-6 sm:-my-6"
      >
        <section
          v-for="state in team.states"
          :key="state.id"
        >
          <header class="flex h-9 items-center gap-2 bg-muted px-6">
            <WorkflowStateIcon
              :type="state.type"
              :color="state.color"
            />
            <span class="font-medium text-highlighted">{{ state.name }}</span>
            <span class="text-dimmed">0</span>
          </header>
        </section>

        <p class="py-12 text-center text-muted">
          No issues in {{ team.name }} yet.
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>
