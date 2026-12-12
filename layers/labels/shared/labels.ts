import { z } from 'zod'
import type { MemberRole } from '#layers/workspace/shared/domain'
import type { Label } from '#layers/workspace/shared/types'

/** A label as the labels settings list it. */
export interface LabelSummary extends Label {
  /** Issues outside the trash that have it. */
  issueCount: number
}

/** The colors the picker offers, like Linear's. Any "#rrggbb" is accepted. */
export const LABEL_COLORS = [
  '#95a2b3', '#5e6ad2', '#26b5ce', '#4cb782', '#f2c94c', '#f2994a', '#eb5757', '#bb87fc', '#4ea7fc', '#0f783c'
] as const

/** The color of a label made without choosing one (from a label picker): stable per name. */
export function defaultLabelColor(name: string): (typeof LABEL_COLORS)[number] {
  let hash = 0
  for (const char of name) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  }
  return LABEL_COLORS[hash % LABEL_COLORS.length]!
}

export const LABELS_PER_WORKSPACE_MAX = 250

export const labelNameSchema = z.string().trim().min(1, 'Enter a label name').max(40)
// Only hex: the color ends up in a style attribute.
export const labelColorSchema = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Use a color like #eb5757')

export const createLabelSchema = z.object({ name: labelNameSchema, color: labelColorSchema })
export type CreateLabelInput = z.input<typeof createLabelSchema>

export const updateLabelSchema = z.object({ name: labelNameSchema.optional(), color: labelColorSchema.optional() })
  .refine(patch => patch.name !== undefined || patch.color !== undefined, 'Nothing to update')
export type UpdateLabelInput = z.input<typeof updateLabelSchema>

/** Anyone creates and edits labels; only owners and admins delete them, as that takes them off every issue. */
export function canDeleteLabels(role: MemberRole): boolean {
  return role !== 'member'
}
