import type { ProjectStatus } from '#layers/workspace/shared/domain'
import type { ProjectSummary } from '../../shared/projects'

export interface NewProject {
  id: string
  name: string
  description: string
  status: ProjectStatus
  leadId: string | null
  targetDate: string | null
}

export type ProjectPatch = Partial<Omit<NewProject, 'id'>>

export interface ProjectRepository {
  /** The workspace's projects by name; progress counts live issues of `teamIds` only. */
  list(workspaceId: string, teamIds: string[]): Promise<ProjectSummary[]>
  find(workspaceId: string, id: string, teamIds: string[]): Promise<ProjectSummary | undefined>
  /**
   * Adds the project unless the workspace already has `max` projects (`full`) or one of that
   * name in any case (`taken`). The cap is checked in the same statement as the insert.
   */
  create(workspaceId: string, project: NewProject, max: number): Promise<'created' | 'taken' | 'full'>
  /** False if the new name is taken. */
  update(id: string, patch: ProjectPatch): Promise<boolean>
  /** Its issues stay, out of any project. */
  delete(id: string): Promise<void>
}
