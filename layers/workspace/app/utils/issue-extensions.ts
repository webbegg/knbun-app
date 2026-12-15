import type { Component, ComputedRef, MaybeRefOrGetter } from 'vue'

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

/** A section of the issue page, under the description, rendered with `{ identifier, issueId }`, by `order`. */
export interface IssueSection {
  id: string
  order: number
  component: Component
}

/** A small badge in each issue row and card, rendered with `{ issueId, identifier }`, by `order`. Shows nothing when it has nothing to say. */
export interface IssueBadge {
  id: string
  order: number
  component: Component
}

/**
 * A filter in a team's issue views (menu, chips, matching), stored under its `id` with the
 * view. `useMatcher` runs in the view's setup and says, for the team, whether an issue (by id)
 * has a value; it may load its data lazily (until then, nothing matches).
 */
export interface IssueFilter {
  id: string
  label: string
  icon: string
  options: readonly { value: string, label: string }[]
  useMatcher: (slug: MaybeRefOrGetter<string>, teamKey: MaybeRefOrGetter<string>) => ComputedRef<(issueId: string, value: string) => boolean>
}

const sections = new Map<string, IssueSection>()
const badges = new Map<string, IssueBadge>()
const filters = new Map<string, IssueFilter>()

/** Call from a plugin. */
export function registerIssueSection(section: IssueSection) {
  sections.set(section.id, section)
}

export function issueSections(): IssueSection[] {
  return [...sections.values()].sort((a, b) => a.order - b.order)
}

/** Call from a plugin. */
export function registerIssueBadge(badge: IssueBadge) {
  badges.set(badge.id, badge)
}

export function issueBadges(): IssueBadge[] {
  return [...badges.values()].sort((a, b) => a.order - b.order)
}

/** Call from a plugin. */
export function registerIssueFilter(filter: IssueFilter) {
  filters.set(filter.id, filter)
}

export function issueFilters(): IssueFilter[] {
  return [...filters.values()]
}
