<script setup lang="ts">
defineOptions({ name: 'NewIdeaPage' })

/**
 * Capture on the phone (M4 S7): a large note field and links. The note is kept on this device
 * and sent when knbun is reachable, so a bad connection never loses it.
 */
const { slug } = useCurrentWorkspace()

useHead({ title: 'Capture idea' })
</script>

<template>
  <UDashboardPanel id="idea-new">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <AppBreadcrumb :items="[{ label: 'Ideas', to: `/${slug}/ideas` }, { label: 'Capture idea' }]" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-xl py-2">
        <IdeaCaptureForm large />
      </div>
    </template>
  </UDashboardPanel>
</template>
