<script setup lang="ts">
// Issue page: title, description, sub-issues, activity and the properties sidebar.
const route = useRoute()
const { slug, data: shell } = useCurrentWorkspace()
const identifier = computed(() => String(route.params.identifier ?? ''))
const { data: issue, error } = useIssueQuery(slug, identifier)

const team = computed(() => issue.value && shell.value?.teams.find(t => t.id === issue.value!.teamId))
</script>

<template>
  <IssueDetail
    v-if="issue && team"
    :issue="issue"
    :team="team"
  />
  <UDashboardPanel
    v-else
    id="issue-loading"
  >
    <template #body>
      <p
        v-if="error"
        class="py-12 text-center text-muted"
      >
        Issue not found.
      </p>
      <div
        v-else
        class="mx-auto w-full max-w-3xl space-y-3 pt-8"
      >
        <USkeleton class="h-7 w-2/3" />
        <USkeleton class="h-24 w-full" />
      </div>
    </template>
  </UDashboardPanel>
</template>
