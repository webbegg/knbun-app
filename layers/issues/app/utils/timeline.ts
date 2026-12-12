import { PRIORITIES } from '#layers/issues/shared/domain'
import type { ActivityField } from '#layers/issues/shared/types'
import type { WorkflowStateType } from '#layers/workspace/shared/domain'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`

/**
 * "just now", "5 min ago", "3 hours ago", "yesterday", "3 days ago", then a date
 * ("Oct 2", "Oct 2, 2025"). Spelled out rather than Intl.RelativeTimeFormat, whose
 * wording differs between ICU versions.
 */
export function formatRelativeTime(time: number, now = Date.now()): string {
  const elapsed = now - time
  if (elapsed < MINUTE) {
    return 'just now'
  }
  if (elapsed < HOUR) {
    return `${Math.floor(elapsed / MINUTE)} min ago`
  }
  if (elapsed < DAY) {
    return plural(Math.floor(elapsed / HOUR), 'hour')
  }
  if (elapsed < 2 * DAY) {
    return 'yesterday'
  }
  if (elapsed < 7 * DAY) {
    return plural(Math.floor(elapsed / DAY), 'day')
  }
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear()
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' }).format(time)
}

export interface ActivityLookup {
  stateName: (id: string) => string | undefined
  memberName: (id: string) => string | undefined
  issueIdentifier: (id: string) => string | undefined
  labelName: (id: string) => string | undefined
  projectName: (id: string) => string | undefined
  milestoneName: (id: string) => string | undefined
}

const priorityLabel = (value: string | null) => PRIORITIES.find(p => String(p.value) === value)?.label ?? 'an unknown priority'

/** The sentence after the actor's name, e.g. "changed status from Backlog to Todo". */
export function describeActivity({ field, from, to }: { field: ActivityField, from: string | null, to: string | null }, lookup: ActivityLookup): string {
  switch (field) {
    case 'state': {
      const name = (id: string | null) => (id && lookup.stateName(id)) ?? 'a deleted status'
      return `changed status from ${name(from)} to ${name(to)}`
    }
    case 'priority':
      return to === '0' ? 'removed priority' : `set priority to ${priorityLabel(to)}`
    case 'assignee':
      return to ? `assigned the issue to ${lookup.memberName(to) ?? 'a former member'}` : 'removed the assignee'
    case 'title':
      return `renamed the issue to “${to ?? ''}”`
    case 'parent':
      return to ? `made this a sub-issue of ${lookup.issueIdentifier(to) ?? 'another issue'}` : 'removed the parent issue'
    case 'label': {
      const id = to ?? from ?? ''
      const name = lookup.labelName(id)
      return `${to ? 'added' : 'removed'} ${name ? `the label ${name}` : 'a deleted label'}`
    }
    case 'project': {
      const project = (id: string) => {
        const name = lookup.projectName(id)
        return name ? `the project ${name}` : 'a deleted project'
      }
      return to ? `moved the issue to ${project(to)}` : `removed the issue from ${project(from ?? '')}`
    }
    case 'milestone': {
      const milestone = (id: string) => {
        const name = lookup.milestoneName(id)
        return name ? `the milestone ${name}` : 'a deleted milestone'
      }
      return to ? `moved the issue to ${milestone(to)}` : `removed the issue from ${milestone(from ?? '')}`
    }
  }
}

const DONE_TYPES: readonly WorkflowStateType[] = ['completed', 'canceled']

/** Sub-issues in a completed or canceled state count as done. */
export function subIssueProgress(children: readonly { stateId: string }[], states: readonly { id: string, type: WorkflowStateType }[]) {
  const doneIds = new Set(states.filter(s => DONE_TYPES.includes(s.type)).map(s => s.id))
  return { done: children.filter(c => doneIds.has(c.stateId)).length, total: children.length }
}
