<script setup lang="ts">
// The server's "From idea:" links point here; the idea opens as a panel on the Ideas page.
const route = useRoute('workspace-ideas-id')
await navigateTo({ path: `/${route.params.workspace}/ideas`, query: { idea: route.params.id } }, { replace: true })
</script>

<template>
  <div />
</template>
