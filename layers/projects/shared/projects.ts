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

/** A project as the projects pages show it. Progress only counts issues of the viewer's teams. */
export interface ProjectSummary extends Project {
  /** Markdown. */
  description: string
  progress: ProjectProgress
  /** Epoch milliseconds. */
  createdAt: number
}

export const PROJECTS_PER_WORKSPACE_MAX = 500
export const PROJECT_DESCRIPTION_MAX = 10_000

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

/** Completed share of the project, 0–1 (0 with nothing to do). */
export function progressRatio({ completed, total }: ProjectProgress): number {
  return total === 0 ? 0 : completed / total
}
