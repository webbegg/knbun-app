import type { MaybeRefOrGetter } from 'vue'
import type { Command, CommandGroup, ShortcutHintGroup } from '../utils/commands'

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
const registry = shallowReactive(new Map<string, MaybeRefOrGetter<CommandGroup>>())
const hintRegistry = shallowReactive(new Map<string, MaybeRefOrGetter<ShortcutHintGroup>>())

function register<T>(map: Map<string, T>, id: string, value: T) {
  map.set(id, value)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (map.get(id) === value) {
        map.delete(id)
      }
    })
  }
}

/**
 * Contributes a command group for as long as the calling component (or effect
 * scope) is alive. Pass a getter to keep the items reactive.
 */
export function registerCommands(id: string, group: MaybeRefOrGetter<CommandGroup>) {
  register(registry, id, group)
}

/**
 * Describes keys a component binds itself (not through a command) so the shortcut
 * help sheet lists them while that component is alive.
 */
export function registerShortcutHints(id: string, group: MaybeRefOrGetter<ShortcutHintGroup>) {
  register(hintRegistry, id, group)
}

const helpOpen = ref(false)

/**
 * Whether the shortcut help sheet is open. Components that bind their own keys
 * (J/K, Esc) bind nothing while it is, so keys don't act on the page behind it.
 */
export function useShortcutHelpOpen() {
  return helpOpen
}

/** The shortcut help sheet for whatever is on screen now. */
export function useShortcutSheet() {
  return computed(() => buildShortcutSheet(
    [...registry.values()].map(group => toValue(group)),
    [...hintRegistry.values()].map(group => toValue(group))
  ))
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
