import { PRIORITIES } from '#layers/issues/shared/domain'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Member, Project, TeamWithStates } from '#layers/workspace/shared/types'

const UNDOABLE = new Set(['stateId', 'priority', 'assigneeId', 'labelIds', 'projectId'])

/** Property changes get an undo toast; text edits already have the editor's own undo. */
export function isUndoablePatch(patch: UpdateIssueInput): boolean {
  const keys = Object.keys(patch)
  return keys.length > 0 && keys.every(key => UNDOABLE.has(key))
}

/** The patch that puts the patched fields back to what `issue` had. */
export function inversePatch(issue: Issue, patch: UpdateIssueInput): UpdateIssueInput {
  return Object.fromEntries(Object.keys(patch).map(key => [key, issue[key as keyof Issue]])) as UpdateIssueInput
}

function describeChange(patch: UpdateIssueInput, team: TeamWithStates, members: readonly Member[], projects: readonly Project[], several: boolean): string | null {
  const entries = Object.entries(patch)
  if (entries.length !== 1) {
    return null
  }
  const [key, value] = entries[0]!
  switch (key) {
    case 'stateId': {
      const state = team.states.find(s => s.id === value)
      return state ? `moved to ${state.name}` : null
    }
    case 'priority': {
      const priority = PRIORITIES.find(p => p.value === value)
      return priority ? `priority set to ${priority.label}` : null
    }
    case 'assigneeId': {
      if (value === null) {
        return 'unassigned'
      }
      const member = members.find(m => m.id === value)
      return member ? `assigned to ${member.name}` : null
    }
    case 'projectId': {
      if (value === null) {
        return several ? 'removed from their projects' : 'removed from its project'
      }
      const project = projects.find(p => p.id === value)
      return project ? `moved to ${project.name}` : null
    }
    default:
      return null
  }
}

/** The toast title for a change, e.g. "ENG-4 moved to Done" or "3 issues assigned to Ana". */
export function describeUpdate(issues: readonly Issue[], patch: UpdateIssueInput, team: TeamWithStates, members: readonly Member[], projects: readonly Project[] = []): string {
  const subject = issues.length === 1 ? issues[0]!.identifier : `${issues.length} issues`
  return `${subject} ${describeChange(patch, team, members, projects, issues.length > 1) ?? 'updated'}`
}
