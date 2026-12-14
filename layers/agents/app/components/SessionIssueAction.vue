<script setup lang="ts">
/** "Open session" in an issue's header, and in the command palette while the issue is open (owners and admins). */
const props = defineProps<{ identifier: string }>()

const { data: shell } = useCurrentWorkspace()
const canOpen = computed(() => shell.value !== undefined && shell.value.role !== 'member')
const opening = ref(false)

registerCommands('agents:issue-session', () => ({
  id: 'issue-session',
  label: 'Issue',
  order: 15,
  items: canOpen.value ? [{ id: 'open-session', label: `Open an agent session for ${props.identifier}`, icon: 'i-lucide-terminal', onSelect: () => (opening.value = true) }] : []
}))
</script>

<template>
  <template v-if="canOpen">
    <UButton
      icon="i-lucide-terminal"
      label="Open session"
      color="neutral"
      variant="ghost"
      size="sm"
      @click="opening = true"
    />
    <SessionOpenModal
      v-model:open="opening"
      :target="{ issue: identifier }"
      :label="identifier"
    />
  </template>
</template>
