# Shortcut help

Source: layers/ui/app/components/KnShortcutHelp.vue, layers/ui/app/utils/commands.ts

The `?` sheet lists every shortcut that works on the current screen, grouped like the palette. It is built by `buildShortcutSheet` from the registered commands plus hint groups.

## Inputs

- Commands with a `shortcut` appear automatically (see `command-palette.md`).
- Keys a component handles itself (list navigation with `J`/`K`, `Esc`) are described with `registerShortcutHints(id, { id, label, order, hints })`, where each hint has a `label` and alternative `keys` in defineShortcuts form.

A key is listed once, under whoever claims it first, matching the key that actually runs.

## Use it when

- A component handles a key outside the command registry: register a hint so the sheet stays complete.

## Don't

- Don't write a separate shortcut list in a page or doc; the sheet is the list.
