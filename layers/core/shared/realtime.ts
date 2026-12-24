import { Option, Schema } from 'effect'

/** Sent with every API request from a tab, so the server can tag the changes it makes. */
export const CLIENT_ID_HEADER = 'x-knbun-client'

const CLIENT_ID = /^[\w-]{8,64}$/

/**
 * Published when a user's memberships in a workspace change: they left it, or joined
 * or left one of its teams. Their open live-update streams for that workspace listen
 * on it and close; the browser reconnects and subscribes to what it may see now (or
 * gets 404 once they're out of the workspace).
 */
export const membershipTopic = (workspaceId: string, userId: string) => `membership:${workspaceId}:${userId}`

/** Changes to what the whole workspace shares (labels, projects). Every member's stream listens. */
export const workspaceTopic = (workspaceId: string) => `workspace:${workspaceId}`

/** Changes to a team's issues. Its members' streams listen. */
export const teamTopic = (teamId: string) => `team:${teamId}`

/**
 * Something shared by the whole workspace changed (labels, projects): subscribers refetch
 * the workspace's data. `issues` when issues changed with it, e.g. a label or project was
 * deleted and so left its issues.
 */
export interface WorkspaceChange {
  scope: 'workspace'
  issues: boolean
}

/** How use-cases announce a WorkspaceChange, without knowing about the bus. */
export interface WorkspaceEvents {
  publish(workspaceId: string, change: Omit<WorkspaceChange, 'scope'>): void
}

export function isClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID.test(value)
}

/**
 * What changed, never the data itself: subscribers refetch through the normal,
 * authorized endpoints. `issue` means the issue's fields (and so its activity);
 * `timeline` means only its comments.
 */
export interface IssueChange {
  scope: 'issue' | 'timeline'
  teamKey: string
  identifier: string
}

/** A document, its revisions or its comments changed. Ids only; `projectId` null for a workspace-level one. */
export interface DocsChange {
  scope: 'docs'
  documentId: string
  projectId: string | null
}

/** An agent session, its activities or artifacts changed. Ids only; `projectId` as opened, or null. */
export interface SessionsChange {
  scope: 'sessions'
  sessionId: string
  projectId: string | null
}

/** An idea, its references or its proposals changed (M4 S2). Ids only. */
export interface IdeasChange {
  scope: 'ideas'
  ideaId: string
}

/**
 * Boards changed by one applied batch. Ids only: for every card the batch touched, the board it
 * sat on before and after, and its own id when it is a board. A tab refetches the board it shows
 * when its id, or one in its path, is named.
 */
export interface BoardsChange {
  scope: 'boards'
  boardIds: string[]
}

/** What browsers receive on a workspace's live-update stream. */
export type LiveChange = IssueChange | WorkspaceChange | DocsChange | SessionsChange | IdeasChange | BoardsChange

/** A change on the server's bus. `origin` is the tab that made it; it never leaves the server. */
export type LiveEvent = LiveChange & { origin: string | null }

/** An issue change on the server's bus. */
export type IssueEvent = IssueChange & { origin: string | null }

/** What one connection receives: nothing for the tab's own change, and never another tab's id. */
export function eventForClient({ origin, ...change }: LiveEvent, clientId: string | null): LiveChange | null {
  return origin !== null && origin === clientId ? null : change as LiveChange
}

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))

const LiveChangeMessage = Schema.fromJsonString(Schema.Union([
  Schema.Struct({
    scope: Schema.Literals(['issue', 'timeline']),
    teamKey: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(10)),
    identifier: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(24))
  }),
  Schema.Struct({ scope: Schema.Literal('workspace'), issues: Schema.Boolean }),
  Schema.Struct({ scope: Schema.Literal('docs'), documentId: Id, projectId: Schema.NullOr(Id) }),
  Schema.Struct({ scope: Schema.Literal('sessions'), sessionId: Id, projectId: Schema.NullOr(Id) }),
  Schema.Struct({ scope: Schema.Literal('ideas'), ideaId: Id }),
  Schema.Struct({ scope: Schema.Literal('boards'), boardIds: Schema.mutable(Schema.Array(Id)) })
]))
const decodeLiveChange = Schema.decodeUnknownOption(LiveChangeMessage)

/** Parses one server-sent message; anything malformed is null. */
export function parseLiveChange(raw: string): LiveChange | null {
  return Option.getOrNull(decodeLiveChange(raw)) as LiveChange | null
}
