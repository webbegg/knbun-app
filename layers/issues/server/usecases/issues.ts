import { forbidden, invalid, notFound } from '#layers/core/shared/errors'
import { membershipTopic } from '#layers/core/shared/realtime'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import { createIssueSchema, issueIdentifier, parseIssueIdentifier, updateIssueSchema } from '../../shared/domain'
import type { CreateIssueInput, UpdateIssueInput } from '../../shared/domain'
import { buildTimeline, commentInputSchema, createsParentCycle, issueChanges } from '../../shared/detail'
import type { CommentInput } from '../../shared/detail'
import type { Issue, IssueComment, TimelineEntry } from '../../shared/types'
import type { CommentRepository, IssueEventPublisher, IssueRecord, IssueRepository } from '../domain/ports'
import type { IssueChange } from '../../shared/events'

export interface IssueDeps {
  workspaces: WorkspaceRepository
  issues: IssueRepository
  comments: CommentRepository
  events: IssueEventPublisher
}

/** Changes are published per team: only that team's members can see its issues. */
const teamTopic = (teamId: string) => `team:${teamId}`

function publish(deps: IssueDeps, team: TeamWithStates, scope: IssueChange['scope'], number: number) {
  deps.events.publish(teamTopic(team.id), { scope, teamKey: team.key, identifier: issueIdentifier(team.key, number) })
}

/**
 * The team, if the user belongs to both the workspace and the team.
 * Anything else is not_found, so neither workspaces nor teams can be probed.
 */
async function requireTeam({ workspaces }: IssueDeps, userId: string, slug: string, teamKey: string): Promise<TeamWithStates> {
  const membership = await workspaces.findMembership(slug, userId)
  const teams = membership ? await workspaces.listTeamsWithStates(membership.workspace.id, userId) : []
  const team = teams.find(t => t.key === teamKey.toUpperCase())
  if (!team) {
    throw notFound('Team not found')
  }
  return team
}

async function requireIssue(deps: IssueDeps, userId: string, slug: string, identifier: string) {
  const parsed = parseIssueIdentifier(identifier)
  if (!parsed) {
    throw notFound('Issue not found')
  }
  const team = await requireTeam(deps, userId, slug, parsed.teamKey).catch(() => {
    throw notFound('Issue not found')
  })
  const record = await deps.issues.findByNumber(team.id, parsed.number)
  if (!record) {
    throw notFound('Issue not found')
  }
  return { team, record }
}

function assertBelongsToTeam(team: TeamWithStates, patch: { stateId?: string, assigneeId?: string | null }) {
  if (patch.stateId !== undefined && !team.states.some(s => s.id === patch.stateId)) {
    throw invalid('That status does not belong to this team')
  }
  if (patch.assigneeId && !team.memberIds.includes(patch.assigneeId)) {
    throw invalid('The assignee must be a member of this team')
  }
}

/** The parent must be an issue of the same team, and never the issue itself or one of its sub-issues. */
async function assertValidParent(deps: IssueDeps, team: TeamWithStates, issueId: string, parentId: string | null | undefined) {
  if (!parentId) {
    return
  }
  const links = await deps.issues.listParentLinks(team.id)
  const parentOf = new Map(links.map(link => [link.id, link.parentId]))
  if (!parentOf.has(parentId)) {
    throw invalid('The parent issue must belong to this team')
  }
  if (createsParentCycle(issueId, parentId, parentOf)) {
    throw invalid('An issue cannot be nested under itself or its sub-issues')
  }
}

const toIssue = (team: TeamWithStates, record: IssueRecord): Issue => ({
  ...record,
  identifier: issueIdentifier(team.key, record.number)
})

export async function listTeamIssues(deps: IssueDeps, userId: string, slug: string, teamKey: string): Promise<Issue[]> {
  const team = await requireTeam(deps, userId, slug, teamKey)
  const records = await deps.issues.listByTeam(team.id)
  return records.map(record => toIssue(team, record))
}

export async function createIssue(deps: IssueDeps, userId: string, slug: string, teamKey: string, input: CreateIssueInput): Promise<Issue> {
  const team = await requireTeam(deps, userId, slug, teamKey)
  const data = createIssueSchema.parse(input)
  assertBelongsToTeam(team, data)
  const id = crypto.randomUUID()
  await assertValidParent(deps, team, id, data.parentId)

  const defaultState = team.states[0]
  if (!defaultState) {
    throw invalid('This team has no workflow states')
  }
  const record = await deps.issues.create({
    id,
    teamId: team.id,
    title: data.title,
    description: data.description ?? '',
    stateId: data.stateId ?? defaultState.id,
    priority: data.priority,
    assigneeId: data.assigneeId ?? null,
    parentId: data.parentId ?? null,
    creatorId: userId
  })
  publish(deps, team, 'issue', record.number)
  return toIssue(team, record)
}

export async function getIssue(deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<Issue> {
  const { team, record } = await requireIssue(deps, userId, slug, identifier)
  return toIssue(team, record)
}

export async function updateIssue(deps: IssueDeps, userId: string, slug: string, identifier: string, input: UpdateIssueInput): Promise<Issue> {
  const { team, record } = await requireIssue(deps, userId, slug, identifier)
  const patch = updateIssueSchema.parse(input)
  assertBelongsToTeam(team, patch)
  await assertValidParent(deps, team, record.id, patch.parentId)

  const updated = await deps.issues.update(record.id, patch, { actorId: userId, changes: issueChanges(record, patch) })
  if (!updated) {
    throw notFound('Issue not found')
  }
  publish(deps, team, 'issue', updated.number)
  return toIssue(team, updated)
}

export async function getIssueTimeline(deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<TimelineEntry[]> {
  const { record } = await requireIssue(deps, userId, slug, identifier)
  const [activity, comments] = await Promise.all([
    deps.issues.listActivity(record.id),
    deps.comments.listByIssue(record.id)
  ])
  return buildTimeline(record, activity, comments)
}

export async function addComment(deps: IssueDeps, userId: string, slug: string, identifier: string, input: CommentInput): Promise<IssueComment> {
  const { team, record } = await requireIssue(deps, userId, slug, identifier)
  const { body } = commentInputSchema.parse(input)
  const comment = await deps.comments.create({ id: crypto.randomUUID(), issueId: record.id, authorId: userId, body })
  publish(deps, team, 'timeline', record.number)
  return comment
}

/** The comment, if it is on this issue and written by the user. */
async function requireOwnComment(deps: IssueDeps, userId: string, slug: string, identifier: string, commentId: string) {
  const { team, record } = await requireIssue(deps, userId, slug, identifier)
  const comment = await deps.comments.find(record.id, commentId)
  if (!comment) {
    throw notFound('Comment not found')
  }
  if (comment.authorId !== userId) {
    throw forbidden('Only the author can change this comment')
  }
  return { team, record, comment }
}

export async function updateComment(deps: IssueDeps, userId: string, slug: string, identifier: string, commentId: string, input: CommentInput): Promise<IssueComment> {
  const { team, record, comment } = await requireOwnComment(deps, userId, slug, identifier, commentId)
  const { body } = commentInputSchema.parse(input)
  const updated = await deps.comments.update(comment.id, body)
  if (!updated) {
    throw notFound('Comment not found')
  }
  publish(deps, team, 'timeline', record.number)
  return updated
}

export async function deleteComment(deps: IssueDeps, userId: string, slug: string, identifier: string, commentId: string): Promise<void> {
  const { team, record, comment } = await requireOwnComment(deps, userId, slug, identifier, commentId)
  await deps.comments.delete(comment.id)
  publish(deps, team, 'timeline', record.number)
}

/** The topics a member may follow in a workspace: one per team they belong to. Non-members get not_found. */
export async function listEventTopics({ workspaces }: IssueDeps, userId: string, slug: string): Promise<{ topics: string[], revokedTopic: string }> {
  const membership = await workspaces.findMembership(slug, userId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  const teams = await workspaces.listTeamsWithStates(membership.workspace.id, userId)
  return {
    topics: teams.map(team => teamTopic(team.id)),
    // Leaving or being removed ends the stream, so nothing more reaches them.
    revokedTopic: membershipTopic(membership.workspace.id, userId)
  }
}
