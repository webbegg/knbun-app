<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Workspace } from '#layers/workspace/shared/types'

const props = defineProps<{
  workspace: Workspace
  collapsed?: boolean
}>()

const { data: workspaces } = useWorkspacesQuery()
const { logOut } = useWorkspaceSession()

const items = computed<DropdownMenuItem[][]>(() => [
  (workspaces.value ?? []).map(w => ({
    label: w.name,
    avatar: { text: initials(w.name), size: '2xs' as const },
    to: `/${w.slug}`,
    checked: w.slug === props.workspace.slug,
    type: 'checkbox' as const
  })),
  [{ label: 'Create workspace', icon: 'i-lucide-plus', to: '/onboarding' }],
  [{ label: 'Log out', icon: 'i-lucide-log-out', onSelect: logOut }]
])

function initials(name: string) {
  return name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
}
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'start' }"
    :ui="{ content: 'w-60' }"
  >
    <UButton
      color="neutral"
      variant="ghost"
      :square="collapsed"
      class="min-w-0 font-medium text-highlighted"
      :class="collapsed ? '' : 'flex-1'"
      :label="collapsed ? undefined : workspace.name"
      :avatar="{ text: initials(workspace.name), size: '2xs' }"
      trailing-icon="i-lucide-chevron-down"
      :ui="{ trailingIcon: collapsed ? 'hidden' : 'text-dimmed size-3' }"
    />
  </UDropdownMenu>
</template>
