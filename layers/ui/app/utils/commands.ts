/**
 * Command model shared by the palette, global shortcuts and (later) context menus.
 * Feature layers contribute commands; the UI layer renders and binds them.
 * Kept free of Vue/Nuxt imports so it can be unit-tested in plain Node.
 */
export interface Command {
  id: string
  label: string
  icon?: string
  suffix?: string
  /** defineShortcuts key: `c`, sequence `g-i`, combo `meta_k`. */
  shortcut?: string
  disabled?: boolean
  to?: string
  onSelect?: () => void
}

export interface CommandGroup {
  id: string
  label: string
  /** Lower comes first in the palette. */
  order: number
  items: Command[]
}

/** A key bound outside the command registry (list navigation, Esc), described for the help sheet. */
export interface ShortcutHint {
  label: string
  /** Alternative keys, each in defineShortcuts form: `['j', 'arrowdown']`. */
  keys: string[]
}

export interface ShortcutHintGroup {
  id: string
  label: string
  order: number
  hints: ShortcutHint[]
}

export interface ShortcutSheetSection {
  id: string
  label: string
  /** `keys` holds one display-key list per alternative: `[['G', 'I']]`, `[['J'], ['arrowdown']]`. */
  rows: { label: string, keys: string[][] }[]
}

export interface ShortcutConflict {
  shortcut: string
  commands: string[]
}

export function shortcutToKbds(shortcut: string): string[] {
  return shortcut
    .split(/[-_]/)
    .map(key => key.length === 1 ? key.toUpperCase() : key)
}

export function sortGroups(groups: CommandGroup[]): CommandGroup[] {
  return [...groups].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
}

/**
 * The help sheet: every command shortcut and hint, grouped and in palette order.
 * Disabled commands are listed (their key works once there is something to act on).
 * A key appears once, under whoever claims it first, matching `collectShortcuts`.
 */
export function buildShortcutSheet(commandGroups: CommandGroup[], hintGroups: ShortcutHintGroup[]): ShortcutSheetSection[] {
  const sources = [
    ...commandGroups.map(group => ({
      ...group,
      rows: group.items.flatMap(command => command.shortcut ? [{ label: command.label, keys: [command.shortcut] }] : [])
    })),
    ...hintGroups.map(group => ({ ...group, rows: group.hints }))
  ].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))

  const shown = new Set<string>()
  const sections: ShortcutSheetSection[] = []
  for (const source of sources) {
    const rows = source.rows.flatMap((row) => {
      const keys = row.keys.filter(key => !shown.has(key))
      keys.forEach(key => shown.add(key))
      return keys.length ? [{ label: row.label, keys: keys.map(shortcutToKbds) }] : []
    })
    if (rows.length) {
      sections.push({ id: source.id, label: source.label, rows })
    }
  }
  return sections
}

/**
 * Builds the defineShortcuts map from command groups. The first command that
 * claims a shortcut keeps it; later claims are reported as conflicts.
 * While `blocked()` is true no shortcut runs, e.g. when the key belongs to an open menu.
 */
export function collectShortcuts(groups: CommandGroup[], run: (command: Command) => void, blocked: () => boolean = () => false) {
  const owners = new Map<string, Command[]>()
  for (const group of sortGroups(groups)) {
    for (const command of group.items) {
      if (!command.shortcut || command.disabled) {
        continue
      }
      owners.set(command.shortcut, [...owners.get(command.shortcut) ?? [], command])
    }
  }

  const shortcuts: Record<string, () => void> = {}
  const conflicts: ShortcutConflict[] = []
  for (const [shortcut, commands] of owners) {
    shortcuts[shortcut] = () => {
      if (!blocked()) {
        run(commands[0]!)
      }
    }
    if (commands.length > 1) {
      conflicts.push({ shortcut, commands: commands.map(c => c.id) })
    }
  }
  return { shortcuts, conflicts }
}
