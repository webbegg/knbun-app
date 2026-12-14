# State icons

Source: layers/issues/app/components/IssuePriorityIcon.vue, layers/workspace/app/components/WorkflowStateIcon.vue, layers/workspace/app/components/ProjectStatusIcon.vue, layers/projects/app/components/ProjectHealthBadge.vue, layers/projects/app/components/ProjectProgress.vue

Small icons that carry meaning through colour and shape: issue priority, workflow state, project status, project health and project progress. Colour is the meaning here, so these are where colour belongs.

## Inputs

- `IssuePriorityIcon`: `priority` (0 none, 1 urgent, 2–4 high to low).
- `WorkflowStateIcon`: the workflow state's type and colour.
- `ProjectStatusIcon`: `status`.
- `ProjectHealthBadge`: `health` (or `null` for "No updates"), `iconOnly`, `focusable` (default `true`).
- `ProjectProgress`: `progress`, `withCounts`, `focusable` (default `true`).

Their colours come from shared domain data (`PROJECT_STATUSES`, `PROJECT_HEALTHS`, workflow states in `layers/*/shared/`), not from tokens; the server and MCP use the same data.

`ProjectHealthBadge` and `ProjectProgress` explain themselves with a `UTooltip` that shows on hover and on keyboard focus (they are focusable). Inside a link, such as a projects list row, pass `:focusable="false"` so no focusable element sits inside the link; the tooltip then shows on hover only. Classes passed by the caller land on the inner trigger span.

## Use it when

- Showing a state anywhere (rows, boards, headers, menus): reuse the icon so the same state always looks the same.

## Don't

- Don't pick a new colour for a state in a component; change the shared data instead.
- Don't rely on colour alone where the label is hidden: keep a text label or a tooltip.
