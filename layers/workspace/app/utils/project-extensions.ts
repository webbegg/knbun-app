import type { Component } from 'vue'

// Ways other layers add to a project's page without the projects layer knowing them
// (e.g. docs adds a Documents section and a line to the delete confirmation).
// Module scope is safe here: the app is client-only (ssr: false), one user per tab.

/** A section on the project page, rendered with `{ projectId }`, by `order`. */
export interface ProjectSection {
  id: string
  order: number
  component: Component
}

/** A sentence for the project delete confirmation, or null when there's nothing to say. */
export type ProjectDeleteWarning = (slug: string, projectId: string) => Promise<string | null>

const sections = new Map<string, ProjectSection>()
const warnings = new Map<string, ProjectDeleteWarning>()

/** Call from a plugin. */
export function registerProjectSection(section: ProjectSection) {
  sections.set(section.id, section)
}

export function projectSections(): ProjectSection[] {
  return [...sections.values()].sort((a, b) => a.order - b.order)
}

/** Call from a plugin. */
export function registerProjectDeleteWarning(id: string, warning: ProjectDeleteWarning) {
  warnings.set(id, warning)
}

/** What every registered warning says about deleting the project; one that fails says nothing. */
export async function projectDeleteWarnings(slug: string, projectId: string): Promise<string[]> {
  const said = await Promise.all([...warnings.values()].map(warning => warning(slug, projectId).catch(() => null)))
  return said.filter((sentence): sentence is string => sentence !== null)
}
