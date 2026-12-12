import { Option, Schema, SchemaGetter } from 'effect'
import type { MemberRole } from '#layers/workspace/shared/domain'
import { Label } from '#layers/workspace/shared/types'

/** A label as the labels settings list it. */
export const LabelSummary = Schema.Struct({
  ...Label.fields,
  /** Issues outside the trash that have it. */
  issueCount: Schema.Number
})
export type LabelSummary = typeof LabelSummary.Type
export const LabelSummaries = Schema.mutable(Schema.Array(LabelSummary))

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

export const LabelName = Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter a label name' }), Schema.isMaxLength(40, { message: 'Use at most 40 characters' }))

/** Whether `name` would be accepted as a label name (the settings form's check). */
export const isLabelName = (name: string): boolean => Option.isSome(Schema.decodeUnknownOption(LabelName)(name))

// Only hex: the color ends up in a style attribute.
const LabelColor = Schema.Trim.pipe(
  Schema.decodeTo(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/, { message: 'Use a color like #eb5757' })), {
    decode: SchemaGetter.toLowerCase(),
    encode: SchemaGetter.transform(color => color)
  })
)

export const CreateLabelPayload = Schema.Struct({ name: LabelName, color: LabelColor })
/** What a client sends to create a label. */
export type CreateLabelInput = typeof CreateLabelPayload.Encoded
/** The same, decoded: trimmed name, lowercase color. */
export type NewLabelInput = typeof CreateLabelPayload.Type

// Fields are `optionalKey` (absent, never undefined): JSON has no undefined.
export const UpdateLabelPayload = Schema.Struct({ name: Schema.optionalKey(LabelName), color: Schema.optionalKey(LabelColor) })
  .check(Schema.makeFilter(patch => Object.keys(patch).length > 0 || 'Nothing to update'))
export type UpdateLabelInput = typeof UpdateLabelPayload.Encoded
export type LabelPatch = typeof UpdateLabelPayload.Type

/** Anyone creates and edits labels; only owners and admins delete them, as that takes them off every issue. */
export function canDeleteLabels(role: MemberRole): boolean {
  return role !== 'member'
}
