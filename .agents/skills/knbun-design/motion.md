# Motion

Motion in knbun is short and quiet: it confirms what happened, it never decides when something happens.

## Rules

- **Tokens only.** Every transition uses one duration token and the one easing: `transition-colors duration-(--kn-dur-quick) ease-snappy`. The tokens are in `tokens.md`; they drop to `0ms` with reduced motion, so you never handle that yourself.
- **Movement animates only `opacity` and `transform`.** Position, size and appearance use `transition-opacity`, `transition-transform` or `transition` (which covers both), never layout properties.
- **Colour may transition only as quick hover and focus feedback**, with `--kn-dur-quick`.
- **State changes at once.** Data, selection and focus update immediately; an animation never delays them, and nothing waits for one to finish.
- **No bounce or overshoot.**
- **No motion that runs forever**, except a loading spinner (`animate-spin`) shown only while waiting, as in `layers/issues/app/components/IssueLabelMenu.vue` and `layers/auth/app/pages/verify-email/[token].vue`.

## Which duration

- `--kn-dur-quick`: hover and focus feedback, small toggles.
- `--kn-dur-surface`: a menu, panel or toast appearing or leaving.
- `--kn-dur-fade`: a slow fade, rarely needed.

## Enforced

`knbun-design/no-raw-design-values` reports `duration-<number>`, `duration-[…]`, `ease-[…]`, any `ease-*` other than `ease-snappy`, and a `transition*` class without both a `duration-(--kn-dur-*)` class and `ease-snappy` in the same class string.
