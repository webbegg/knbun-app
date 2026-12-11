<script setup lang="ts">
defineOptions({ name: 'MembersSettingsPage' })

const { slug, data: shell } = useCurrentWorkspace()
const canInvite = computed(() => shell.value !== undefined && shell.value.role !== 'member')
</script>

<template>
  <UDashboardPanel id="members">
    <template #header>
      <UDashboardNavbar title="Members" />
    </template>

    <template #body>
      <div
        v-if="shell"
        class="mx-auto w-full max-w-2xl space-y-8 py-8"
      >
        <MemberInvites
          v-if="canInvite"
          :slug="slug"
        />
        <MemberList
          :slug="slug"
          :my-role="shell.role"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
