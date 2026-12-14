import type { Session } from '#layers/agents/shared/sessions'

export interface SessionGroup {
  /** The project, or null for "No project" (no project, or a deleted one). */
  id: string | null
  name: string
  sessions: Session[]
}

/**
 * The Workbench layout (M2 S9): sessions awaiting input first, then the others by the
 * project they were opened in, projects by name and "No project" last. Within each, the
 * list's own order (newest activity first) is kept.
 */
export function groupSessions(sessions: readonly Session[], projects: readonly { id: string, name: string }[]): { needsInput: Session[], groups: SessionGroup[] } {
  const nameOf = new Map(projects.map(p => [p.id, p.name]))
  const needsInput = sessions.filter(s => s.state === 'awaitingInput')
  const byProject = new Map<string | null, Session[]>()
  for (const s of sessions) {
    if (s.state === 'awaitingInput') {
      continue
    }
    const key = s.projectId !== null && nameOf.has(s.projectId) ? s.projectId : null
    byProject.set(key, [...byProject.get(key) ?? [], s])
  }
  const groups = [...byProject.entries()]
    .map(([id, list]): SessionGroup => ({ id, name: id === null ? 'No project' : nameOf.get(id)!, sessions: list }))
    .sort((a, b) => Number(a.id === null) - Number(b.id === null) || a.name.localeCompare(b.name))
  return { needsInput, groups }
}

/** The sidebar badge: how many of the sessions the viewer can see are awaiting input. */
export function needsInputCount(sessions: readonly Session[] | undefined): number {
  return sessions?.filter(s => s.state === 'awaitingInput').length ?? 0
}
