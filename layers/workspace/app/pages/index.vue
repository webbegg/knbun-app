<script setup lang="ts">
// Entry point: reopen the last workspace, else the first one, else onboarding.
const { data, error } = useWorkspacesQuery()

watchEffect(() => {
  const workspaces = data.value
  if (!workspaces) {
    return
  }
  if (workspaces.length === 0) {
    navigateTo('/onboarding', { replace: true })
    return
  }
  const last = lastWorkspace.get()
  const target = workspaces.find(w => w.slug === last) ?? workspaces[0]!
  navigateTo(`/${target.slug}`, { replace: true })
})
</script>

<template>
  <div class="flex min-h-svh items-center justify-center bg-sidebar">
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      title="Could not load your workspaces"
      class="max-w-sm"
    />
  </div>
</template>
