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
  count(workspaceId: string): Promise<number>
  /** False if the workspace already has a project of that name (in any case). */
  create(workspaceId: string, project: NewProject): Promise<boolean>
  /** False if the new name is taken. */
  update(id: string, patch: ProjectPatch): Promise<boolean>
  /** Its issues stay, out of any project. */
  delete(id: string): Promise<void>
}
