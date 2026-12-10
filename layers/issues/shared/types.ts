export interface Issue {
  id: string
  teamId: string
  number: number
  /** Human id, e.g. "ENG-42". */
  identifier: string
  title: string
  description: string
  stateId: string
  priority: number
  assigneeId: string | null
  creatorId: string
  /** Epoch milliseconds. */
  createdAt: number
  updatedAt: number
}
