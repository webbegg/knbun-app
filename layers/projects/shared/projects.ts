import { z } from 'zod'
import { PROJECT_STATUS_VALUES } from '#layers/workspace/shared/domain'
import type { MemberRole } from '#layers/workspace/shared/domain'
import type { Project } from '#layers/workspace/shared/types'

export interface ProjectProgress {
  /** Issues in a completed status. */
  completed: number
  /** Issues that count towards the project: all but canceled ones. */
  total: number
}

/** How a project is going, as its latest update says. */
export const PROJECT_HEALTHS = [
  { value: 'on_track', label: 'On track', color: '#4cb782', icon: 'i-lucide-circle-check' },
  { value: 'at_risk', label: 'At risk', color: '#f2994a', icon: 'i-lucide-circle-alert' },
  { value: 'off_track', label: 'Off track', color: '#eb5757', icon: 'i-lucide-circle-x' }
] as const
export type ProjectHealth = typeof PROJECT_HEALTHS[number]['value']
export const PROJECT_HEALTH_VALUES = PROJECT_HEALTHS.map(h => h.value) as [ProjectHealth, ...ProjectHealth[]]

/** A project as the projects pages show it. Progress only counts issues of the viewer's teams. */
export interface ProjectSummary extends Project {
  /** Markdown. */
  description: string
  progress: ProjectProgress
  /** Epoch milliseconds. */
  createdAt: number
  /** From the latest update; null before the first one. */
  health: ProjectHealth | null
  /** When the latest update was posted (epoch ms), or null. */
  lastUpdateAt: number | null
  /** People on it besides the lead, in the order they were added. */
  memberIds: string[]
}

/** A post on a project: how it's going, and why. */
export interface ProjectUpdate {
  id: string
  projectId: string
  /** Null once the author's account is gone. */
  authorId: string | null
  health: ProjectHealth
  /** Markdown. */
  body: string
  /** Epoch milliseconds. */
  createdAt: number
  /** Epoch milliseconds of the last edit, or null. */
  editedAt: number | null
}

export const PROJECTS_PER_WORKSPACE_MAX = 500
export const PROJECT_DESCRIPTION_MAX = 10_000
export const PROJECT_UPDATE_MAX = 10_000
/** The project page loads them all, so keep it bounded. */
export const UPDATES_PER_PROJECT_MAX = 1000

const updateBody = z.string().trim().min(1, 'Write what changed').max(PROJECT_UPDATE_MAX)

export const projectUpdateSchema = z.object({
  health: z.enum(PROJECT_HEALTH_VALUES),
  body: updateBody
})
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>

export const editProjectUpdateSchema = z.object({
  health: z.enum(PROJECT_HEALTH_VALUES).optional(),
  body: updateBody.optional()
}).refine(patch => patch.health !== undefined || patch.body !== undefined, 'Nothing to update')
export type EditProjectUpdateInput = z.input<typeof editProjectUpdateSchema>

export const projectNameSchema = z.string().trim().min(1, 'Enter a project name').max(80)
const id = z.string().min(1).max(64)
/** A real calendar day as "YYYY-MM-DD". */
const targetDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-31')
  .refine((day) => {
    // "2027-02-30" is either an invalid date or rolls over to March, depending on the engine.
    const date = new Date(`${day}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day)
  }, 'That date does not exist')

export const createProjectSchema = z.object({
  name: projectNameSchema,
  description: z.string().max(PROJECT_DESCRIPTION_MAX).optional(),
  status: z.enum(PROJECT_STATUS_VALUES).default('planned'),
  leadId: id.nullable().optional(),
  targetDate: targetDate.nullable().optional()
})
export type CreateProjectInput = z.input<typeof createProjectSchema>

export const updateProjectSchema = z.object({
  name: projectNameSchema.optional(),
  description: z.string().max(PROJECT_DESCRIPTION_MAX).optional(),
  status: z.enum(PROJECT_STATUS_VALUES).optional(),
  leadId: id.nullable().optional(),
  targetDate: targetDate.nullable().optional()
}).refine(patch => Object.values(patch).some(value => value !== undefined), 'Nothing to update')
export type UpdateProjectInput = z.input<typeof updateProjectSchema>

/** The workspace shell loads every project's, so keep them bounded. */
export const MILESTONES_PER_PROJECT_MAX = 50

const milestoneName = z.string().trim().min(1, 'Enter a milestone name').max(80)

export const createMilestoneSchema = z.object({
  name: milestoneName,
  targetDate: targetDate.nullable().optional()
})
export type CreateMilestoneInput = z.input<typeof createMilestoneSchema>

export const updateMilestoneSchema = z.object({
  name: milestoneName.optional(),
  targetDate: targetDate.nullable().optional()
}).refine(patch => patch.name !== undefined || patch.targetDate !== undefined, 'Nothing to update')
export type UpdateMilestoneInput = z.input<typeof updateMilestoneSchema>

/** Anyone creates and edits projects; only owners and admins delete them, as that takes every issue out. */
export function canDeleteProjects(role: MemberRole): boolean {
  return role !== 'member'
}

/**
 * Progress over these issues, the way the server counts it: completed ones out of all
 * but the canceled. `stateType` maps a status id to its kind.
 */
export function issuesProgress(issues: readonly { stateId: string }[], stateType: ReadonlyMap<string, string>): ProjectProgress {
  const types = issues.map(issue => stateType.get(issue.stateId))
  return {
    completed: types.filter(type => type === 'completed').length,
    total: types.filter(type => type !== 'canceled').length
  }
}

/** Whether someone is on the project, as its lead or a member: "my projects". */
export function isOnProject(project: Pick<ProjectSummary, 'leadId' | 'memberIds'>, userId: string): boolean {
  return userId !== '' && (project.leadId === userId || project.memberIds.includes(userId))
}

/** Completed share of the project, 0–1 (0 with nothing to do). */
export function progressRatio({ completed, total }: ProjectProgress): number {
  return total === 0 ? 0 : completed / total
}
