<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import type { Command } from '../utils/commands'

// Global command palette (Ctrl/⌘ K) and the keyboard shortcuts behind every command.
// With a `memoryKey`, reopening restores the last query (selected, so typing replaces it);
// closing with Esc forgets it.
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ memoryKey?: string }>()

const groups = useCommandGroups()

const memory = computed(() => createQueryMemory(import.meta.client ? localStorage : undefined, props.memoryKey))
const searchTerm = ref('')
// The palette empties its input on select; `typed` keeps what the user had typed.
let typed = ''
let selecting = false
let escaped = false

watch(searchTerm, (term) => {
  if (!selecting) {
    typed = term
  }
}, { flush: 'sync' })

watch(open, (isOpen) => {
  if (isOpen) {
    selecting = false
    escaped = false
    searchTerm.value = memory.value.recall()
  } else if (escaped) {
    memory.value.forget()
  } else {
    memory.value.remember(typed)
  }
})

const content = {
  onEscapeKeyDown: () => { escaped = true },
  onOpenAutoFocus: (event: Event) => {
    const root = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    requestAnimationFrame(() => root?.querySelector('input')?.select())
  }
}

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
        selecting = true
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

registerShortcutHints('ui:general', {
  id: 'ui:general',
  label: 'General',
  order: 0,
  hints: [{ label: 'Open command palette', keys: ['meta_k'] }]
})
</script>

<template>
  <UDashboardSearch
    v-model:open="open"
    v-model:search-term="searchTerm"
    :groups="paletteGroups"
    :content="content"
    placeholder="Type a command or search…"
    shortcut="meta_k"
    :color-mode="false"
    :fuse="{ resultLimit: 30 }"
  />
</template>
