import { Schema, SchemaGetter } from 'effect'

/** Workflow categories, in the order they appear on a board. */
export const WORKFLOW_STATE_TYPES = ['backlog', 'unstarted', 'started', 'completed', 'canceled'] as const
export type WorkflowStateType = typeof WORKFLOW_STATE_TYPES[number]

export interface WorkflowStateTemplate {
  name: string
  type: WorkflowStateType
  color: string
}

/** States every new team starts with. */
export const DEFAULT_WORKFLOW_STATES: readonly WorkflowStateTemplate[] = [
  { name: 'Backlog', type: 'backlog', color: '#bec2c8' },
  { name: 'Todo', type: 'unstarted', color: '#e2e2e2' },
  { name: 'In Progress', type: 'started', color: '#f2c94c' },
  { name: 'In Review', type: 'started', color: '#0f783c' },
  { name: 'Done', type: 'completed', color: '#5e6ad2' },
  { name: 'Canceled', type: 'canceled', color: '#95a2b3' }
]

/** Where a project stands, in the order they are listed. Like Linear's. */
export const PROJECT_STATUSES = [
  { value: 'backlog', label: 'Backlog', color: '#bec2c8' },
  { value: 'planned', label: 'Planned', color: '#e2e2e2' },
  { value: 'started', label: 'In Progress', color: '#f2c94c' },
  { value: 'paused', label: 'Paused', color: '#95a2b3' },
  { value: 'completed', label: 'Completed', color: '#5e6ad2' },
  { value: 'canceled', label: 'Canceled', color: '#95a2b3' }
] as const
export type ProjectStatus = typeof PROJECT_STATUSES[number]['value']
export const PROJECT_STATUS_VALUES = PROJECT_STATUSES.map(s => s.value) as [ProjectStatus, ...ProjectStatus[]]

export const MEMBER_ROLES = ['owner', 'admin', 'member'] as const
export type MemberRole = typeof MEMBER_ROLES[number]

const SLUG_MAX = 32
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** First path segments the app owns; a workspace slug must not shadow them. */
const RESERVED_SLUGS = new Set([
  'api', 'login', 'signup', 'logout', 'onboarding', 'settings', 'admin', 'auth', 'join', 'invite', '_nuxt'
])

export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, '')
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug)
}

/** Short uppercase key used as an issue prefix, e.g. "ENG" in ENG-42. */
export function deriveTeamKey(name: string): string {
  const words = name.toUpperCase().match(/[A-Z]+/g) ?? []
  if (words.length === 0) {
    return 'TEAM'
  }
  const key = words.length > 1
    ? words.map(w => w[0]).join('')
    : words[0]!
  return key.slice(0, words.length > 1 ? 5 : 3)
}

export const WorkspaceSlug = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(SLUG_MAX),
  Schema.isPattern(SLUG_PATTERN, { message: 'Use lowercase letters, numbers and dashes' }),
  Schema.makeFilter((slug: string) => !isReservedSlug(slug) || 'This URL is reserved')
)

/** Trimmed, then 1 to 60 characters. */
const WorkspaceName = Schema.Trim.check(
  Schema.isMinLength(1, { message: 'Enter a workspace name' }),
  Schema.isMaxLength(60)
)

/** Form-level validation: both fields as the user sees them, no slug derivation. */
export const workspaceFormSchema = Schema.toStandardSchemaV1(Schema.Struct({
  name: WorkspaceName,
  slug: WorkspaceSlug
}))

/** API input: the slug is optional and derived from the (trimmed) name when missing. */
export const CreateWorkspacePayload = Schema.Struct({
  name: WorkspaceName,
  slug: Schema.optionalKey(WorkspaceSlug)
}).pipe(Schema.decodeTo(Schema.Struct({ name: Schema.String, slug: WorkspaceSlug }), {
  decode: SchemaGetter.transform(({ name, slug }) => ({ name, slug: slug ?? slugify(name) })),
  encode: SchemaGetter.transform(input => input)
}))

/** What a client sends to create a workspace. */
export type CreateWorkspaceInput = typeof CreateWorkspacePayload.Encoded
/** The same, decoded: trimmed name, slug always present and valid. */
export type NewWorkspaceInput = typeof CreateWorkspacePayload.Type
