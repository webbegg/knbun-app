import type { Component } from 'vue'

// Ways other layers add to an issue's page without the issues layer knowing them
// (e.g. agents adds "Open session" to its header).
// Module scope is safe here: the app is client-only (ssr: false), one user per tab.

/** An action in the issue page's header, rendered with `{ identifier }`, by `order`. */
export interface IssueAction {
  id: string
  order: number
  component: Component
}

const actions = new Map<string, IssueAction>()

/** Call from a plugin. */
export function registerIssueAction(action: IssueAction) {
  actions.set(action.id, action)
}

export function issueActions(): IssueAction[] {
  return [...actions.values()].sort((a, b) => a.order - b.order)
}
