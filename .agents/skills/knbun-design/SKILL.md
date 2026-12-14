---
name: knbun-design
description: knbun's design rules for coding agents. Load before building or changing any UI in layers/*/app (pages, components, composables that show text, palette commands). Covers tokens, wording, and the shared UI pieces and patterns.
---

# knbun design

knbun is dense, calm and keyboard-first: cool greys on one LCH hue, colour only for meaning, one indigo accent. The full rationale is in `docs/research/linear-ux-architecture.md` §3. These files describe the rules; the values live in code.

## Key rules

- **Tokens only.** Colours, type sizes and easing come from `layers/ui/app/assets/css/main.css` (see `tokens.md`). No hex, `rgb()` or `lch()` literals and no arbitrary colour values such as `bg-[#fff]` in `layers/*/app`.
- **One accent per screen.** Indigo (`primary`) marks the one primary action on a screen. Everything else is neutral.
- **Colour only for meaning.** Status, priority, health and labels carry colour; chrome does not.
- **Sentence case** for every label, title and button: "Create issue", not "Create Issue".
- **Mono for identifiers and numbers** (`ENG-42`, counts, dates in tables): `font-mono`.
- **Keyboard reachable.** Every action has a command in the palette (`components/command-palette.md`); anything that shows text on hover also shows it on focus.
- **Say it plainly.** Use the words in `vocabulary.md`.
- **Motion is short and token-based.** `duration-(--kn-dur-*)` with `ease-snappy`; movement animates only opacity and transform; colour transitions only as quick hover or focus feedback; state never waits for an animation; no bounce; nothing runs forever except a loading spinner (`motion.md`).

## Files

- `tokens.md`: what each token in `main.css` is for.
- `motion.md`: durations, easing and what may move.
- `vocabulary.md`: the "Never say → Say" table for the app's own wording.
- `components/command-palette.md`: commands, groups and shortcuts.
- `components/shortcut-help.md`: the keyboard shortcut sheet.
- `components/state-icons.md`: priority, workflow state, project status, health and progress icons.
- `components/empty-state.md`: empty screens and lists.
- `components/confirm-delete.md`: confirming a destructive action.
