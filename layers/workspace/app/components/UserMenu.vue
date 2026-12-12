<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

defineProps<{ collapsed?: boolean }>()

const colorMode = useColorMode()
const { user, logOut } = useWorkspaceSession()
const changingEmail = ref(false)

const items = computed<DropdownMenuItem[][]>(() => [
  [{ type: 'label', label: user.value?.name, description: user.value?.email }],
  [{ label: 'Change email', icon: 'i-lucide-at-sign', onSelect: () => { changingEmail.value = true } }, {
    label: colorMode.value === 'dark' ? 'Light theme' : 'Dark theme',
    icon: colorMode.value === 'dark' ? 'i-lucide-sun' : 'i-lucide-moon',
    onSelect: (e: Event) => {
      e.preventDefault()
      colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark'
    }
  }],
  [{ label: 'Log out', icon: 'i-lucide-log-out', onSelect: logOut }]
])
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'start', side: 'top' }"
    :ui="{ content: 'w-60' }"
  >
    <UButton
      color="neutral"
      variant="ghost"
      block
      :square="collapsed"
      :label="collapsed ? undefined : user?.name"
      :avatar="{ alt: user?.name, size: '2xs' }"
      class="justify-start text-muted"
    />
  </UDropdownMenu>
  <ChangeEmailModal v-model:open="changingEmail" />
</template>
