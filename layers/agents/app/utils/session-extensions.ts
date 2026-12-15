import type { Component } from 'vue'
import type { SessionKind } from '#layers/agents/shared/sessions'

// Ways other layers add to a session's drawer without the agents layer knowing them (e.g.
// coding adds Changes, M6 S6). Module scope is safe: the app is client-only, one user per tab.

/**
 * A tab beside the conversation of a session of one of `kinds`, rendered with
 * `{ session, canManage }`, by `order`.
 */
export interface SessionPanel {
  id: string
  label: string
  icon: string
  order: number
  kinds: readonly SessionKind[]
  component: Component
}

const panels = new Map<string, SessionPanel>()

/** Call from a plugin. */
export function registerSessionPanel(panel: SessionPanel) {
  panels.set(panel.id, panel)
}

export function sessionPanels(kind: SessionKind): SessionPanel[] {
  return [...panels.values()].filter(panel => panel.kinds.includes(kind)).sort((a, b) => a.order - b.order)
}
