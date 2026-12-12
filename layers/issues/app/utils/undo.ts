import { PRIORITIES } from '#layers/issues/shared/domain'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Member, Milestone, Project, TeamWithStates } from '#layers/workspace/shared/types'

const UNDOABLE = new Set(['stateId', 'priority', 'assigneeId', 'labelIds', 'projectId', 'milestoneId'])

/**
 * The patch with the milestone cleared when it moves the issue to another project, as the
 * server does: the change shows at once, and undo (inversePatch) puts the milestone back.
 */
export function withMilestoneCleared(issue: Issue, patch: UpdateIssueInput): UpdateIssueInput {
  const moves = patch.projectId !== undefined && patch.projectId !== issue.projectId
  return moves && patch.milestoneId === undefined && issue.milestoneId !== null ? { ...patch, milestoneId: null } : patch
}

/** Property changes get an undo toast; text edits already have the editor's own undo. */
export function isUndoablePatch(patch: UpdateIssueInput): boolean {
  const keys = Object.keys(patch)
  return keys.length > 0 && keys.every(key => UNDOABLE.has(key))
}

/** The patch that puts the patched fields back to what `issue` had. */
export function inversePatch(issue: Issue, patch: UpdateIssueInput): UpdateIssueInput {
  return Object.fromEntries(Object.keys(patch).map(key => [key, issue[key as keyof Issue]])) as UpdateIssueInput
}

function describeChange(patch: UpdateIssueInput, team: TeamWithStates, members: readonly Member[], projects: readonly Project[], milestones: readonly Milestone[], several: boolean): string | null {
  // A milestone cleared by a project move is part of that move.
  const entries = Object.entries(patch).filter(([key]) => key !== 'milestoneId' || patch.projectId === undefined)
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
    case 'milestoneId': {
      if (value === null) {
        return several ? 'removed from their milestones' : 'removed from its milestone'
      }
      const milestone = milestones.find(m => m.id === value)
      return milestone ? `moved to ${milestone.name}` : null
    }
    default:
      return null
  }
}

/** The toast title for a change, e.g. "ENG-4 moved to Done" or "3 issues assigned to Ana". */
export function describeUpdate(issues: readonly Issue[], patch: UpdateIssueInput, team: TeamWithStates, members: readonly Member[], projects: readonly Project[] = [], milestones: readonly Milestone[] = []): string {
  const subject = issues.length === 1 ? issues[0]!.identifier : `${issues.length} issues`
  return `${subject} ${describeChange(patch, team, members, projects, milestones, issues.length > 1) ?? 'updated'}`
}
