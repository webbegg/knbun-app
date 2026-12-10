import { PRIORITIES } from '#layers/issues/shared/domain'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Member, TeamWithStates } from '#layers/workspace/shared/types'

/** The properties that share one picker, one shortcut and one inline chip each. */
export type IssuePropertyKind = 'state' | 'priority' | 'assignee'

export interface PropertyOption {
  kind: IssuePropertyKind
  value: string | number | null
  label: string
}

export const PROPERTY_META: Record<IssuePropertyKind, { label: string, placeholder: string, shortcut: string }> = {
  state: { label: 'Change status', placeholder: 'Change status…', shortcut: 's' },
  priority: { label: 'Set priority', placeholder: 'Set priority…', shortcut: 'p' },
  assignee: { label: 'Assign to', placeholder: 'Assign to…', shortcut: 'a' }
}

export function propertyOptions(kind: IssuePropertyKind, team: TeamWithStates, members: readonly Member[]): PropertyOption[] {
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
  }
}

const FIELD = { state: 'stateId', priority: 'priority', assignee: 'assigneeId' } as const

export function propertyValue(issue: Issue, kind: IssuePropertyKind): string | number | null {
  return issue[FIELD[kind]]
}

export function propertyPatch(kind: IssuePropertyKind, value: string | number | null): UpdateIssueInput {
  return { [FIELD[kind]]: value } as UpdateIssueInput
}
