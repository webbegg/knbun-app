# Confirm delete

Source: layers/docs/app/pages/[workspace]/doc/[id].vue, layers/projects/app/pages/[workspace]/project/[id].vue, layers/labels/app/pages/[workspace]/settings/labels.vue, layers/members/app/components/MemberList.vue

A pattern, not a knbun component: an inline `UModal` on the page that owns the thing being removed.

## Inputs

`UModal` with a `title` naming the thing ("Delete this project?"), a `description` saying what happens to related data, and two buttons: a neutral Cancel and an `error` coloured button whose label repeats the verb ("Delete project").

## Use it when

- The action cannot be undone, or undoing it is not obvious.

## Don't

- Don't confirm actions that offer undo (issue changes show an undo toast instead).
- Don't use a generic "Are you sure?" title or an "OK" button.
