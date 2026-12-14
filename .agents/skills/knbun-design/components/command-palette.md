# Command palette

Source: layers/ui/app/components/KnCommandPalette.vue, layers/ui/app/components/KnNextKeys.vue, layers/ui/app/utils/commands.ts, layers/ui/app/composables/useCommands.ts

The palette (⌘K / Ctrl K) lists every action the current screen offers, and the same commands drive the global keyboard shortcuts. It is mounted once, in `layers/workspace/app/pages/[workspace].vue`.

## Inputs

A feature contributes a group with `registerCommands(id, group)` from a component or composable; the group goes away when its owner unmounts.

- `CommandGroup`: `id`, `label`, `order` (lower comes first) and `items`.
- `Command`: `id`, `label`, optional `icon` (a Lucide `i-lucide-*` name), `suffix` (quiet text after the label), `shortcut` (defineShortcuts form: `c`, sequence `g-i`, combo `meta_k`), `disabled`, `disabledReason`, and either `to` (a route) or `onSelect`.

Disabled commands stay listed, greyed, so people learn what exists; their shortcut does nothing. Give a disabled command a `disabledReason` ("Nothing to undo", "Focus or select an issue first"): the palette shows it in place of the suffix, and it is searchable, so typing "undo" explains why undo is off.

## Next-keys strip

After the first key of a two-key shortcut (`G`), `KnNextKeys` shows a strip at the bottom listing what can follow (`D` Go to docs), built from the enabled commands by `nextKeys`. It hides on the next key, `Esc`, a click, or when the sequence window (`SEQUENCE_WINDOW_MS`, also the shortcuts' `chainDelay`) ends. Sequences show up there automatically; give them clear labels.

## Use it when

- Adding any user action: it gets a command, so it is reachable without a mouse.
- Adding a shortcut: give the command a `shortcut`. The first group (by `order`) that claims a key keeps it; later claims are logged as conflicts in development.

## Don't

- Don't bind keys with your own `defineShortcuts` for actions that belong in the palette.
- Don't use a shortcut inside inputs or open menus: `collectShortcuts` already blocks keys inside menus, listboxes and dialogs (`insideOverlay`), and the strip uses the same guard plus `typingTarget`.
- Labels are verbs in sentence case ("Create issue", "Go to projects"), using `vocabulary.md`.
