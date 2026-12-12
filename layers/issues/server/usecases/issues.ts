import { conflict, forbidden, invalid, notFound } from '#layers/core/shared/errors'
import { membershipTopic, workspaceTopic } from '#layers/core/shared/realtime'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import { createIssueSchema, issueIdentifier, parseIssueIdentifier, TRASH_DAYS, updateIssueSchema } from '../../shared/domain'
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

/** An archived team's issues are read-only, trash included, until it is unarchived. */
function assertWritable(team: TeamWithStates) {
  if (team.archived) {
    throw conflict(`${team.key} is archived. Unarchive it first.`)
  }
}

/** Like requireIssue, for changes to the issue itself (not trashing or restoring it). */
async function requireWritableIssue(deps: IssueDeps, userId: string, slug: string, identifier: string) {
  const found = await requireIssue(deps, userId, slug, identifier)
  assertWritable(found.team)
  return found
}

/** Like requireIssue, for changes: an issue in the trash is read-only until restored. */
async function requireLiveIssue(deps: IssueDeps, userId: string, slug: string, identifier: string) {
  const found = await requireWritableIssue(deps, userId, slug, identifier)
  if (found.record.deletedAt !== null) {
    throw conflict(`${issueIdentifier(found.team.key, found.record.number)} is deleted. Restore it first.`)
  }
  return found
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
  // Trashed issues stay in the map: restoring one must not close a loop.
  const links = await deps.issues.listParentLinks(team.id)
  const parentOf = new Map(links.map(link => [link.id, link.parentId]))
  const parent = links.find(link => link.id === parentId)
  if (!parent) {
    throw invalid('The parent issue must belong to this team')
  }
  if (parent.deleted) {
    throw invalid(`${issueIdentifier(team.key, parent.number)} is deleted. Restore it first, or choose another parent.`)
  }
  if (createsParentCycle(issueId, parentId, parentOf)) {
    throw invalid('An issue cannot be nested under itself or its sub-issues')
  }
}

/**
 * The labels that exist in the workspace, in the order given. Others are dropped, not
 * refused: a label deleted since the client loaded it shouldn't fail the rest of the
 * change (or an undo). The repository also only attaches the workspace's own labels.
 */
async function workspaceLabels({ workspaces }: IssueDeps, userId: string, slug: string, labelIds: string[] | undefined) {
  if (!labelIds?.length) {
    return labelIds
  }
  const membership = await workspaces.findMembership(slug, userId)
  const known = new Set(membership ? (await workspaces.listLabels(membership.workspace.id)).map(label => label.id) : [])
  return labelIds.filter(id => known.has(id))
}

/** A project must be the workspace's own. */
async function assertWorkspaceProject({ workspaces }: IssueDeps, userId: string, slug: string, projectId: string | null | undefined) {
  if (!projectId) {
    return
  }
  const membership = await workspaces.findMembership(slug, userId)
  const projects = membership ? await workspaces.listProjects(membership.workspace.id) : []
  if (!projects.some(project => project.id === projectId)) {
    throw invalid('That project does not exist in this workspace')
  }
}

/**
 * The milestone the issue will have after `patch`: it must be one of the project the issue
 * ends up in. Moving to another project without naming a milestone clears it.
 */
async function resultingMilestone({ workspaces }: IssueDeps, userId: string, slug: string, record: IssueRecord, patch: UpdateIssueInput) {
  const projectId = patch.projectId === undefined ? record.projectId : patch.projectId
  if (patch.milestoneId === undefined) {
    return projectId !== record.projectId && record.milestoneId !== null ? null : undefined
  }
  if (patch.milestoneId === null) {
    return null
  }
  const membership = await workspaces.findMembership(slug, userId)
  const milestones = membership ? await workspaces.listMilestones(membership.workspace.id) : []
  if (!projectId || !milestones.some(m => m.id === patch.milestoneId && m.projectId === projectId)) {
    throw invalid(projectId ? 'That milestone is not in the issue\'s project' : 'Put the issue in a project before choosing a milestone')
  }
  return patch.milestoneId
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
  assertWritable(team)
  const data = createIssueSchema.parse(input)
  assertBelongsToTeam(team, data)
  const id = crypto.randomUUID()
  await assertValidParent(deps, team, id, data.parentId)
  const labelIds = await workspaceLabels(deps, userId, slug, data.labelIds)
  await assertWorkspaceProject(deps, userId, slug, data.projectId)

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
    labelIds: labelIds ?? [],
    projectId: data.projectId ?? null,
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
  const { team, record } = await requireLiveIssue(deps, userId, slug, identifier)
  const parsed = updateIssueSchema.parse(input)
  assertBelongsToTeam(team, parsed)
  await assertValidParent(deps, team, record.id, parsed.parentId)
  await assertWorkspaceProject(deps, userId, slug, parsed.projectId)
  // Activity is worked out from what will really be set.
  const patch = {
    ...parsed,
    labelIds: await workspaceLabels(deps, userId, slug, parsed.labelIds),
    milestoneId: await resultingMilestone(deps, userId, slug, record, parsed)
  }

  const updated = await deps.issues.update(record.id, patch, { actorId: userId, changes: issueChanges(record, patch) })
  if (!updated) {
    // It went to the trash (or was purged) since requireLiveIssue looked.
    throw conflict(`${issueIdentifier(team.key, record.number)} is deleted. Restore it first.`)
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
  const { team, record } = await requireLiveIssue(deps, userId, slug, identifier)
  const { body } = commentInputSchema.parse(input)
  const comment = await deps.comments.create({ id: crypto.randomUUID(), issueId: record.id, authorId: userId, body })
  publish(deps, team, 'timeline', record.number)
  return comment
}

/** The comment, if it is on this issue and written by the user. */
async function requireOwnComment(deps: IssueDeps, userId: string, slug: string, identifier: string, commentId: string) {
  const { team, record } = await requireLiveIssue(deps, userId, slug, identifier)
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

export { TRASH_DAYS }

/**
 * Moves an issue to the trash. Any team member may, as with every other change.
 * Deleting one that is already there returns it unchanged.
 */
export async function deleteIssue(deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<Issue> {
  const { team, record } = await requireWritableIssue(deps, userId, slug, identifier)
  const trashed = record.deletedAt === null ? await deps.issues.trash(record.id, userId) : undefined
  if (trashed) {
    publish(deps, team, 'issue', trashed.number)
  }
  return toIssue(team, trashed ?? record)
}

/** Takes an issue out of the trash, sub-issues and all. Restoring one that isn't there returns it unchanged. */
export async function restoreIssue(deps: IssueDeps, userId: string, slug: string, identifier: string): Promise<Issue> {
  const { team, record } = await requireWritableIssue(deps, userId, slug, identifier)
  const restored = record.deletedAt === null ? undefined : await deps.issues.restore(record.id)
  if (restored) {
    publish(deps, team, 'issue', restored.number)
  }
  return toIssue(team, restored ?? record)
}

/** A project's issues, outside the trash, from every team the user is in. */
export async function listProjectIssues(deps: IssueDeps, userId: string, slug: string, projectId: string): Promise<Issue[]> {
  const membership = await deps.workspaces.findMembership(slug, userId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  const [projects, teams] = await Promise.all([
    deps.workspaces.listProjects(membership.workspace.id),
    deps.workspaces.listTeamsWithStates(membership.workspace.id, userId)
  ])
  if (!projects.some(project => project.id === projectId)) {
    throw notFound('Project not found')
  }
  const teamById = new Map(teams.map(team => [team.id, team]))
  const records = await deps.issues.listByProject(projectId, teams.map(team => team.id))
  return records.map(record => toIssue(teamById.get(record.teamId)!, record))
}

/** The trash of every team the user is in, most recently deleted first. */
export async function listDeletedIssues(deps: IssueDeps, userId: string, slug: string): Promise<Issue[]> {
  const membership = await deps.workspaces.findMembership(slug, userId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  const teams = await deps.workspaces.listTeamsWithStates(membership.workspace.id, userId)
  const teamById = new Map(teams.map(team => [team.id, team]))
  const records = await deps.issues.listDeleted(teams.map(team => team.id))
  return records.map(record => toIssue(teamById.get(record.teamId)!, record))
}

/** Deletes for good what has been in the trash longer than TRASH_DAYS. Their numbers stay used. */
export function purgeDeletedIssues(issues: IssueRepository, now = Date.now()): Promise<number> {
  return issues.purgeDeletedBefore(now - TRASH_DAYS * 86_400_000)
}

/**
 * The topics a member may follow in a workspace: one per team they belong to, and the
 * workspace's own (labels, projects). Non-members get not_found.
 */
export async function listEventTopics({ workspaces }: IssueDeps, userId: string, slug: string): Promise<{ topics: string[], revokedTopic: string }> {
  const membership = await workspaces.findMembership(slug, userId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  const teams = await workspaces.listTeamsWithStates(membership.workspace.id, userId)
  return {
    topics: [...teams.map(team => teamTopic(team.id)), workspaceTopic(membership.workspace.id)],
    // Leaving or being removed ends the stream, so nothing more reaches them.
    revokedTopic: membershipTopic(membership.workspace.id, userId)
  }
}
