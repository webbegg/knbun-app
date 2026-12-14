# Empty state

Source: layers/docs/app/pages/[workspace]/docs/index.vue, layers/projects/app/pages/[workspace]/projects/index.vue

A pattern, not a knbun component: Nuxt UI's `UEmpty` placed inline where the list would be.

## Inputs

`UEmpty` with an `icon`, a short `title` that states what is missing ("No projects yet"), a `description` that says what to do next, and at most one action (the screen's primary action, so it may use the indigo accent).

## Use it when

- A list or screen has nothing to show yet, or a filter matches nothing (then say so and offer to clear the filter).

## Don't

- Don't add illustrations or more than one action.
- Don't show an empty state while data is still loading.
