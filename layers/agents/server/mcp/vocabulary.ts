import { Invalid } from '#layers/core/shared/errors'
import { nameKey } from '#layers/core/shared/names'
import { PRIORITIES } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates, WorkspaceShell } from '#layers/workspace/shared/types'
import { NOBODY_WORDS, SELF_WORD } from '../../shared/agents'

/** What the vocabulary throws for a name it cannot resolve; the tool answers with its message. */
export const invalid = (message: string) => new Invalid({ message })

/** An issue as an agent reads it: names, not ids. */
export interface IssueSummary {
  identifier: string
  title: string
  status: string
  priority: string
  assignee: string | null
  parent: string | null
  labels: string[]
  project: string | null
  milestone: string | null
}

/** The rule the unique name indexes use, so a name matches exactly what it collides with. */
const same = (a: string, b: string) => nameKey(a) === nameKey(b)
const list = (values: readonly string[]) => values.join(', ')

/**
 * Translates between what agents say (team keys, status and member names,
 * priority labels) and stored ids, for one workspace and the calling agent.
 * Every unknown name is an `invalid` error that lists the valid options.
 */
export function createVocabulary(shell: WorkspaceShell, selfId: string) {
  const memberName = new Map(shell.members.map(m => [m.id, m.name]))
  const stateName = new Map(shell.teams.flatMap(t => t.states.map(s => [s.id, s.name] as const)))
  const labelName = new Map(shell.labels.map(l => [l.id, l.name]))
  const projectName = new Map(shell.projects.map(p => [p.id, p.name]))
  const milestoneName = new Map(shell.milestones.map(m => [m.id, m.name]))
  const teamMembers = (team: TeamWithStates) => shell.members.filter(m => team.memberIds.includes(m.id))

  return {
    /** By key; without one, the only team that isn't archived (an archived one must be named). */
    team(key: string | undefined): TeamWithStates {
      const keys = shell.teams.map(t => t.key)
      if (key === undefined) {
        const active = shell.teams.filter(t => !t.archived)
        if (active.length === 1) {
          return active[0]!
        }
        throw invalid(`Say which team: ${list(keys)}`)
      }
      const team = shell.teams.find(t => same(t.key, key))
      if (!team) {
        throw invalid(`Unknown team "${key}". Teams: ${list(keys)}`)
      }
      return team
    },

    /** A status by name ("In Progress") or by kind ("started"). */
    status(team: TeamWithStates, value: string): string {
      const state = team.states.find(s => same(s.name, value)) ?? team.states.find(s => same(s.type, value))
      if (!state) {
        throw invalid(`Unknown status "${value}". Statuses in ${team.key}: ${list(team.states.map(s => s.name))}`)
      }
      return state.id
    },

    priority(value: string | number): number {
      const found = typeof value === 'number'
        ? PRIORITIES.find(p => p.value === value)
        : same(value, 'none') ? PRIORITIES[0] : PRIORITIES.find(p => same(p.label, value))
      if (!found) {
        throw invalid(`Unknown priority "${value}". Priorities: ${list(PRIORITIES.map(p => p.label))}`)
      }
      return found.value
    },

    /** "me", nobody (null, "none", "unassigned"), or a team member's name. */
    assignee(team: TeamWithStates, value: string | null): string | null {
      if (value === null || NOBODY_WORDS.some(word => same(word, value))) {
        return null
      }
      if (same(value, SELF_WORD)) {
        return selfId
      }
      const candidates = teamMembers(team)
      const matches = candidates.filter(m => same(m.name, value))
      if (matches.length > 1) {
        // Names aren't unique; guessing would assign work to the wrong one.
        throw invalid(`${matches.length} members of ${team.key} are called "${value}", so the name can't pick one`)
      }
      if (!matches[0]) {
        throw invalid(`No member of ${team.key} is called "${value}". Members: ${list(candidates.map(m => m.name))}, or "me"`)
      }
      return matches[0].id
    },

    /** Label ids for these names (any case), each once. */
    labels(names: readonly string[]): string[] {
      const ids = names.map((name) => {
        const label = shell.labels.find(l => same(l.name, name))
        if (!label) {
          throw invalid(`Unknown label "${name.trim()}". Labels: ${shell.labels.length ? list(shell.labels.map(l => l.name)) : 'none yet; people create them in Settings → Labels'}`)
        }
        return label.id
      })
      return [...new Set(ids)]
    },

    /** A project by name (any case), or none (null, "none", "no project"). */
    project(value: string | null): string | null {
      if (value === null || same(value, 'none') || same(value, 'no project')) {
        return null
      }
      const project = shell.projects.find(p => same(p.name, value))
      if (!project) {
        throw invalid(`Unknown project "${value.trim()}". Projects: ${shell.projects.length ? list(shell.projects.map(p => p.name)) : 'none yet; people create them on the Projects page'}`)
      }
      return project.id
    },

    /** A milestone of the project by name (any case), or none (null, "none", "no milestone"). */
    milestone(projectId: string | null, value: string | null): string | null {
      if (value === null || same(value, 'none') || same(value, 'no milestone')) {
        return null
      }
      if (!projectId) {
        throw invalid('Put the issue in a project before choosing a milestone')
      }
      const milestones = shell.milestones.filter(m => m.projectId === projectId)
      const milestone = milestones.find(m => same(m.name, value))
      if (!milestone) {
        throw invalid(`Unknown milestone "${value.trim()}" in ${projectName.get(projectId) ?? 'its project'}. Milestones: ${milestones.length ? list(milestones.map(m => m.name)) : 'none yet; people add them on the project page'}`)
      }
      return milestone.id
    },

    /** `identifiers` maps issue ids to identifiers, to name the parent. */
    describe(issue: Issue, identifiers: ReadonlyMap<string, string>): IssueSummary {
      return {
        identifier: issue.identifier,
        title: issue.title,
        status: stateName.get(issue.stateId) ?? 'Unknown',
        priority: PRIORITIES.find(p => p.value === issue.priority)?.label ?? 'No priority',
        assignee: issue.assigneeId ? memberName.get(issue.assigneeId) ?? 'Former member' : null,
        parent: issue.parentId ? identifiers.get(issue.parentId) ?? null : null,
        // A label deleted since the issue was read is left out.
        labels: issue.labelIds.flatMap(id => labelName.get(id) ?? []),
        project: issue.projectId ? projectName.get(issue.projectId) ?? null : null,
        milestone: issue.milestoneId ? milestoneName.get(issue.milestoneId) ?? null : null
      }
    },

    memberName: (id: string) => memberName.get(id) ?? 'Former member',
    stateName: (id: string) => stateName.get(id) ?? 'Unknown',
    /** Undefined once the label is deleted. */
    labelName: (id: string) => labelName.get(id),
    /** Undefined once the project is deleted. */
    projectName: (id: string) => projectName.get(id),
    /** Undefined once the milestone is deleted. */
    milestoneName: (id: string) => milestoneName.get(id)
  }
}

export type Vocabulary = ReturnType<typeof createVocabulary>
