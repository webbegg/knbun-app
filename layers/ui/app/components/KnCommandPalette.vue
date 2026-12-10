<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import type { Command } from '../utils/commands'

// Global command palette (Ctrl/⌘ K) and the keyboard shortcuts behind every command.
const open = defineModel<boolean>('open', { default: false })

const groups = useCommandGroups()

const paletteGroups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() =>
  groups.value.map(group => ({
    id: group.id,
    label: group.label,
    items: group.items.map(command => ({
      id: command.id,
      label: command.label,
      icon: command.icon,
      suffix: command.suffix,
      disabled: command.disabled,
      kbds: command.shortcut ? shortcutToKbds(command.shortcut) : undefined,
      onSelect: () => {
        open.value = false
        runCommand(command)
      }
    }))
  }))
)

// Keys typed inside an open menu, listbox or dialog belong to it (menu typeahead,
// a modal's own buttons), never to the page behind it.
const insideOverlay = () => !!document.activeElement?.closest('[role="menu"], [role="listbox"], [role="dialog"]')

const bindings = computed(() => {
  const { shortcuts, conflicts } = collectShortcuts(groups.value, (command: Command) => runCommand(command), insideOverlay)
  if (import.meta.dev && conflicts.length) {
    console.warn('[knbun] shortcut conflicts', conflicts)
  }
  return shortcuts
})

defineShortcuts(bindings)
</script>

<template>
  <UDashboardSearch
    v-model:open="open"
    :groups="paletteGroups"
    placeholder="Type a command or search…"
    shortcut="meta_k"
    :color-mode="false"
    :fuse="{ resultLimit: 30 }"
  />
</template>
