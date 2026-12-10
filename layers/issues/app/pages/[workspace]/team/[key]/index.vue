<script setup lang="ts">
// Team issues: resolves the team from the shell, then hands off to the list/board view.
const route = useRoute()
const { data: shell } = useCurrentWorkspace()

const teamKey = computed(() => String(route.params.key ?? '').toUpperCase())
const team = computed(() => shell.value?.teams.find(t => t.key === teamKey.value))
</script>

<template>
  <IssueTeamView
    v-if="team"
    :key="team.id"
    :team="team"
  />
  <UDashboardPanel
    v-else
    id="team-missing"
  >
    <template #body>
      <p class="py-12 text-center text-muted">
        Team not found.
      </p>
    </template>
  </UDashboardPanel>
</template>
