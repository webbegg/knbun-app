import type { UpdateIssueInput } from '../../shared/domain'
import type { IssueChange } from '../../shared/events'
import type { ActivityField, IssueActivity, IssueComment } from '../../shared/types'

/** An issue row without the team key; use-cases add the identifier. */
export interface IssueRecord {
  id: string
  teamId: string
  number: number
  title: string
  description: string
  stateId: string
  priority: number
  assigneeId: string | null
  parentId: string | null
  creatorId: string
  createdAt: number
  updatedAt: number
}

export interface NewIssue {
  id: string
  teamId: string
  title: string
  description: string
  stateId: string
  priority: number
  assigneeId: string | null
  parentId: string | null
  creatorId: string
}

export interface ActivityChange {
  field: ActivityField
  from: string | null
  to: string | null
}

export interface IssueRepository {
  listByTeam(teamId: string): Promise<IssueRecord[]>
  /** Every issue of the team with its parent, for cycle checks. */
  listParentLinks(teamId: string): Promise<{ id: string, parentId: string | null }[]>
  findByNumber(teamId: string, number: number): Promise<IssueRecord | undefined>
  /** Inserts with the next number in the team's sequence. */
  create(input: NewIssue): Promise<IssueRecord>
  /** Applies the patch and records the changes as activity, atomically. */
  update(id: string, patch: UpdateIssueInput, activity: { actorId: string, changes: ActivityChange[] }): Promise<IssueRecord | undefined>
  listActivity(issueId: string): Promise<IssueActivity[]>
}

/** Tells subscribers of a topic (`team:<id>`) that something changed. Fire-and-forget. */
export interface IssueEventPublisher {
  publish(topic: string, change: IssueChange): void
}

export interface CommentRepository {
  listByIssue(issueId: string): Promise<IssueComment[]>
  find(issueId: string, commentId: string): Promise<IssueComment | undefined>
  create(input: { id: string, issueId: string, authorId: string, body: string }): Promise<IssueComment>
  update(commentId: string, body: string): Promise<IssueComment | undefined>
  delete(commentId: string): Promise<void>
}
