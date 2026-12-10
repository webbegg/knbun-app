import type { UpdateIssueInput } from '../../shared/domain'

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
  creatorId: string
}

export interface IssueRepository {
  listByTeam(teamId: string): Promise<IssueRecord[]>
  findByNumber(teamId: string, number: number): Promise<IssueRecord | undefined>
  /** Inserts with the next number in the team's sequence. */
  create(input: NewIssue): Promise<IssueRecord>
  update(id: string, patch: UpdateIssueInput): Promise<IssueRecord | undefined>
}
