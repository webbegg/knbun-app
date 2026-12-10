import type { MaybeRefOrGetter } from 'vue'
import type { Command, CommandGroup } from '../utils/commands'

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
const registry = shallowReactive(new Map<string, MaybeRefOrGetter<CommandGroup>>())

/**
 * Contributes a command group for as long as the calling component (or effect
 * scope) is alive. Pass a getter to keep the items reactive.
 */
export function registerCommands(id: string, group: MaybeRefOrGetter<CommandGroup>) {
  registry.set(id, group)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (registry.get(id) === group) {
        registry.delete(id)
      }
    })
  }
}

/** All registered groups, sorted for the palette. */
export function useCommandGroups() {
  return computed(() => sortGroups([...registry.values()].map(group => toValue(group))))
}

export function runCommand(command: Command) {
  if (command.disabled) {
    return
  }
  if (command.onSelect) {
    command.onSelect()
  } else if (command.to) {
    navigateTo(command.to)
  }
}
