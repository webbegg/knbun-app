import { PRIORITIES } from '#layers/issues/shared/domain'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Label, Member, Project, TeamWithStates } from '#layers/workspace/shared/types'

/** The properties that share one picker, one shortcut and one inline chip each. */
export type IssuePropertyKind = 'state' | 'priority' | 'assignee' | 'project'
/**
 * Everything issues can be filtered and grouped by: the single-valued properties, and
 * labels (several per issue, with their own picker).
 */
export type IssueOptionKind = IssuePropertyKind | 'label'

export interface PropertyOption {
  kind: IssueOptionKind
  value: string | number | null
  label: string
}

export const PROPERTY_META: Record<IssuePropertyKind, { label: string, placeholder: string, shortcut: string }> = {
  state: { label: 'Change status', placeholder: 'Change status…', shortcut: 's' },
  priority: { label: 'Set priority', placeholder: 'Set priority…', shortcut: 'p' },
  assignee: { label: 'Assign to', placeholder: 'Assign to…', shortcut: 'a' },
  project: { label: 'Set project', placeholder: 'Set project…', shortcut: 'shift_p' }
}

export const LABEL_META = { label: 'Add labels', placeholder: 'Add labels…', shortcut: 'l' } as const

export function propertyOptions(
  kind: IssueOptionKind,
  team: TeamWithStates,
  members: readonly Member[],
  labels: readonly Label[] = [],
  projects: readonly Project[] = []
): PropertyOption[] {
  switch (kind) {
    case 'state':
      return team.states.map(state => ({ kind, value: state.id, label: state.name }))
    case 'priority':
      return PRIORITIES.map(p => ({ kind, value: p.value, label: p.label }))
    case 'assignee':
      return [
        { kind, value: null, label: 'No assignee' },
        ...members.filter(m => team.memberIds.includes(m.id)).map(m => ({ kind, value: m.id, label: m.name }))
      ]
    case 'label':
      return [
        { kind, value: null, label: 'No labels' },
        ...labels.map(l => ({ kind, value: l.id, label: l.name }))
      ]
    case 'project':
      return [
        { kind, value: null, label: 'No project' },
        ...projects.map(p => ({ kind, value: p.id, label: p.name }))
      ]
  }
}

const FIELD = { state: 'stateId', priority: 'priority', assignee: 'assigneeId', project: 'projectId' } as const

export function propertyValue(issue: Issue, kind: IssuePropertyKind): string | number | null {
  return issue[FIELD[kind]]
}

export function propertyPatch(kind: IssuePropertyKind, value: string | number | null): UpdateIssueInput {
  return { [FIELD[kind]]: value } as UpdateIssueInput
}

/** Labels every one of the issues has. */
export function labelsOnAll(issues: readonly Issue[]): string[] {
  const [first, ...rest] = issues
  return first ? first.labelIds.filter(id => rest.every(issue => issue.labelIds.includes(id))) : []
}

/** Labels some but not all of the issues have. */
export function labelsOnSome(issues: readonly Issue[]): string[] {
  const all = new Set(labelsOnAll(issues))
  return [...new Set(issues.flatMap(issue => issue.labelIds))].filter(id => !all.has(id))
}

/**
 * Toggles one label on every issue: added to all of them unless they all have it,
 * then taken off all. Only the issues that change get a patch.
 */
export function toggleLabelPatches(issues: readonly Issue[], labelId: string): { issue: Issue, patch: UpdateIssueInput }[] {
  const remove = issues.every(issue => issue.labelIds.includes(labelId))
  return issues
    .filter(issue => issue.labelIds.includes(labelId) === remove)
    .map(issue => ({
      issue,
      patch: { labelIds: remove ? issue.labelIds.filter(id => id !== labelId) : [...issue.labelIds, labelId] }
    }))
}
