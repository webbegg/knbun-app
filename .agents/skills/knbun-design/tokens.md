# Tokens

Token values live only in `layers/ui/app/assets/css/main.css`. This file says what each one is for; it never repeats a value. When you add a custom property to `main.css`, describe it here: `layers/ui/app/utils/design-skill.test.ts` fails otherwise.

Use tokens through Tailwind and Nuxt UI classes (`bg-canvas`, `text-muted`, `border-default`, `text-small`, `ease-snappy`), not through `var(...)` in markup.

## Type and easing (`@theme static`)

- `--font-sans`: Inter, the text face for everything.
- `--font-mono`: JetBrains Mono, for identifiers and numbers (`font-mono`).
- `--text-micro`: the smallest text (counts in badges, keycaps).
- `--text-mini`: chips and secondary metadata (12px).
- `--text-small`: the default UI size: rows, menus, body (13px).
- `--text-regular`: the palette input and larger reading text (15px).
- `--color-sidebar`: the sidebar shell surface, used as `bg-sidebar`.
- `--color-canvas`: the main content surface, used as `bg-canvas`.
- `--ease-snappy`: the one easing curve, used as `ease-snappy`.
- `--kn-dur-quick`: hover and focus feedback, used as `duration-(--kn-dur-quick)`.
- `--kn-dur-surface`: a surface appearing or leaving (menus, panels), used as `duration-(--kn-dur-surface)`.
- `--kn-dur-fade`: slow fades, used as `duration-(--kn-dur-fade)`.

All three drop to `0ms` when the system asks for reduced motion. See `motion.md`.

## Surfaces (light and dark)

- `--kn-bg-sidebar`: source value behind `--color-sidebar`, per colour mode.
- `--kn-bg-canvas`: source value behind `--color-canvas`, per colour mode.
- `--ui-radius`: the base corner radius for Nuxt UI components.
- `--ui-bg`: the default panel background.
- `--ui-bg-muted`: a quieter fill (hovered rows, inputs).
- `--ui-bg-elevated`: popovers, menus and modals.
- `--ui-bg-accented`: selected or pressed fills.

## Borders

- `--ui-border`: the default divider.
- `--ui-border-muted`: hairlines inside dense lists.
- `--ui-border-accented`: borders that must stand out (focused inputs, cards on hover).

## Text

- `--ui-text-dimmed`: placeholders and disabled text.
- `--ui-text-muted`: secondary text and metadata.
- `--ui-text-toned`: text a step below the default, such as descriptions.
- `--ui-text`: the default text colour.
- `--ui-text-highlighted`: titles and the most important text.

## Accent

- `--ui-primary`: the indigo accent. One primary action per screen.
