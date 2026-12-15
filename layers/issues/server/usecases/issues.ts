import { Cause, Clock, Effect } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound } from '#layers/core/shared/errors'
import { membershipTopic, teamTopic, workspaceTopic } from '#layers/core/shared/realtime'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import { issueIdentifier, parseIssueIdentifier, TRASH_DAYS } from '../../shared/domain'
import type { NewIssueInput, UpdateIssueInput } from '../../shared/domain'
import { buildTimeline, createsParentCycle, issueChanges } from '../../shared/detail'
import type { CommentInput } from '../../shared/detail'
import type { Issue } from '../../shared/types'
import type { IssueChange } from '../../shared/events'
import { Comments, IssueEvents, IssueHooks, Issues } from '../domain/ports'
import type { IssueHookEvent, IssueHooksShape, IssueRecord } from '../domain/ports'

/**
 * A request's input, read after the access checks pass (so a stranger learns nothing from a
 * validation error). The API edge has decoded it already (`Effect.succeed`); the MCP tools
 * and the use-case tests decode here.
 */
export type Input<T> = Effect.Effect<T, Invalid>

/** Changes are published per team: only that team's members can see its issues. */

const publish = (team: TeamWithStates, scope: IssueChange['scope'], number: number) => Effect.flatMap(
  Effect.service(IssueEvents),
  events => events.publish(teamTopic(team.id), { scope, teamKey: team.key, identifier: issueIdentifier(team.key, number) })
)

/** The hook event for an issue as written (M5 S3). */
const hookEvent = (team: TeamWithStates, record: IssueRecord, slug: string, actorId: string): IssueHookEvent => ({
  issueId: record.id,
  workspaceSlug: slug,
  actorId,
  teamKey: team.key,
  identifier: issueIdentifier(team.key, record.number),
  stateType: team.states.find(s => s.id === record.stateId)?.type ?? 'backlog'
})

/**
 * Tells the hooks after a write. Nothing the hook does may fail or hold up the write, so it is
 * forked (detached), whatever the provider does with it. It starts at once and runs until its
 * first wait, so a provider that registers its work first has done so when the write answers.
 */
const tellHooks = Effect.fn(function* (call: (hooks: IssueHooksShape) => Effect.Effect<void>, issueId: string) {
  yield* Effect.forkDetach(call(yield* IssueHooks).pipe(
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[issues] a hook for ${issueId} failed`, cause))
  ), { startImmediately: true })
})

const issueNotFound = () => new NotFound({ message: 'Issue not found' })
const deletedConflict = (team: TeamWithStates, number: number) =>
  new Conflict({ message: `${issueIdentifier(team.key, number)} is deleted. Restore it first.` })

/**
 * The team, if the user belongs to both the workspace and the team.
 * Anything else is not_found, so neither workspaces nor teams can be probed.
 */
const requireTeam = Effect.fn(function* (userId: string, slug: string, teamKey: string) {
  const workspaces = yield* Workspaces
  const membership = yield* workspaces.findMembership(slug, userId)
  const teams = membership ? yield* workspaces.listTeamsWithStates(membership.workspace.id, userId) : []
  const team = teams.find(t => t.key === teamKey.toUpperCase())
  if (!team) {
    return yield* new NotFound({ message: 'Team not found' })
  }
  return team
})

const requireIssue = Effect.fn(function* (userId: string, slug: string, identifier: string) {
  const parsed = parseIssueIdentifier(identifier)
  if (!parsed) {
    return yield* issueNotFound()
  }
  const team = yield* requireTeam(userId, slug, parsed.teamKey).pipe(Effect.mapError(issueNotFound))
  const issues = yield* Issues
  const record = yield* issues.findByNumber(team.id, parsed.number)
  if (!record) {
    return yield* issueNotFound()
  }
  return { team, record }
})

/** An archived team's issues are read-only, trash included, until it is unarchived. */
const assertWritable = (team: TeamWithStates) => team.archived
  ? Effect.fail(new Conflict({ message: `${team.key} is archived. Unarchive it first.` }))
  : Effect.void

/** Like requireIssue, for changes to the issue itself (not trashing or restoring it). */
const requireWritableIssue = (userId: string, slug: string, identifier: string) =>
  Effect.tap(requireIssue(userId, slug, identifier), found => assertWritable(found.team))

/** Like requireIssue, for changes: an issue in the trash is read-only until restored. */
const requireLiveIssue = (userId: string, slug: string, identifier: string) =>
  Effect.tap(requireWritableIssue(userId, slug, identifier), found =>
    found.record.deletedAt === null ? Effect.void : Effect.fail(deletedConflict(found.team, found.record.number)))

function assertBelongsToTeam(team: TeamWithStates, patch: { stateId?: string | undefined, assigneeId?: string | null | undefined }) {
  if (patch.stateId !== undefined && !team.states.some(s => s.id === patch.stateId)) {
    return Effect.fail(new Invalid({ message: 'That status does not belong to this team' }))
  }
  if (patch.assigneeId && !team.memberIds.includes(patch.assigneeId)) {
    return Effect.fail(new Invalid({ message: 'The assignee must be a member of this team' }))
  }
  return Effect.void
}

/** The parent must be an issue of the same team, and never the issue itself or one of its sub-issues. */
const assertValidParent = Effect.fn(function* (team: TeamWithStates, issueId: string, parentId: string | null | undefined) {
  if (!parentId) {
    return
  }
  // Trashed issues stay in the map: restoring one must not close a loop.
  const links = yield* (yield* Issues).listParentLinks(team.id)
  const parentOf = new Map(links.map(link => [link.id, link.parentId]))
  const parent = links.find(link => link.id === parentId)
  if (!parent) {
    return yield* new Invalid({ message: 'The parent issue must belong to this team' })
  }
  if (parent.deleted) {
    return yield* new Invalid({ message: `${issueIdentifier(team.key, parent.number)} is deleted. Restore it first, or choose another parent.` })
  }
  if (createsParentCycle(issueId, parentId, parentOf)) {
    return yield* new Invalid({ message: 'An issue cannot be nested under itself or its sub-issues' })
  }
})

/**
 * The labels that exist in the workspace, in the order given. Others are dropped, not
 * refused: a label deleted since the client loaded it shouldn't fail the rest of the
 * change (or an undo). The repository also only attaches the workspace's own labels.
 */
const workspaceLabels = Effect.fn(function* (userId: string, slug: string, labelIds: string[] | undefined) {
  if (!labelIds?.length) {
    return labelIds
  }
  const workspaces = yield* Workspaces
  const membership = yield* workspaces.findMembership(slug, userId)
  const known = new Set(membership ? (yield* workspaces.listLabels(membership.workspace.id)).map(label => label.id) : [])
  return labelIds.filter(id => known.has(id))
})

/** A project must be the workspace's own. */
const assertWorkspaceProject = Effect.fn(function* (userId: string, slug: string, projectId: string | null | undefined) {
  if (!projectId) {
    return
  }
  const workspaces = yield* Workspaces
  const membership = yield* workspaces.findMembership(slug, userId)
  const projects = membership ? yield* workspaces.listProjects(membership.workspace.id) : []
  if (!projects.some(project => project.id === projectId)) {
    return yield* new Invalid({ message: 'That project does not exist in this workspace' })
  }
})

/**
 * The milestone the issue will have after `patch`: it must be one of the project the issue
 * ends up in. Moving to another project without naming a milestone clears it.
 */
const resultingMilestone = Effect.fn(function* (userId: string, slug: string, record: IssueRecord, patch: UpdateIssueInput) {
  const projectId = patch.projectId === undefined ? record.projectId : patch.projectId
  if (patch.milestoneId === undefined) {
    return projectId !== record.projectId && record.milestoneId !== null ? null : undefined
  }
  if (patch.milestoneId === null) {
    return null
  }
  const workspaces = yield* Workspaces
  const membership = yield* workspaces.findMembership(slug, userId)
  const milestones = membership ? yield* workspaces.listMilestones(membership.workspace.id) : []
  if (!projectId || !milestones.some(m => m.id === patch.milestoneId && m.projectId === projectId)) {
    return yield* new Invalid({ message: projectId ? 'That milestone is not in the issue\'s project' : 'Put the issue in a project before choosing a milestone' })
  }
  return patch.milestoneId
})

const toIssue = (team: TeamWithStates, record: IssueRecord): Issue => ({
  ...record,
  identifier: issueIdentifier(team.key, record.number)
})

export const listTeamIssues = Effect.fn('issues.listByTeam')(function* (userId: string, slug: string, teamKey: string) {
  const team = yield* requireTeam(userId, slug, teamKey)
  const records = yield* (yield* Issues).listByTeam(team.id)
  return records.map(record => toIssue(team, record))
})

export const createIssue = Effect.fn('issues.create')(function* (userId: string, slug: string, teamKey: string, input: Input<NewIssueInput>) {
  const team = yield* requireTeam(userId, slug, teamKey)
  yield* assertWritable(team)
  const data = yield* input
  yield* assertBelongsToTeam(team, data)
  const id = crypto.randomUUID()
  yield* assertValidParent(team, id, data.parentId)
  const labelIds = yield* workspaceLabels(userId, slug, data.labelIds)
  yield* assertWorkspaceProject(userId, slug, data.projectId)

  const defaultState = team.states[0]
  if (!defaultState) {
    return yield* new Invalid({ message: 'This team has no workflow states' })
  }
  const record = yield* (yield* Issues).create({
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
  yield* publish(team, 'issue', record.number)
  yield* tellHooks(hooks => hooks.onCreated(hookEvent(team, record, slug, userId)), record.id)
  return toIssue(team, record)
})

export const getIssue = Effect.fn('issues.get')(function* (userId: string, slug: string, identifier: string) {
  const { team, record } = yield* requireIssue(userId, slug, identifier)
  return toIssue(team, record)
})

export const updateIssue = Effect.fn('issues.update')(function* (userId: string, slug: string, identifier: string, input: Input<UpdateIssueInput>) {
  const { team, record } = yield* requireLiveIssue(userId, slug, identifier)
  const parsed = yield* input
  yield* assertBelongsToTeam(team, parsed)
  yield* assertValidParent(team, record.id, parsed.parentId)
  yield* assertWorkspaceProject(userId, slug, parsed.projectId)
  // Activity is worked out from what will really be set.
  const patch = {
    ...parsed,
    labelIds: yield* workspaceLabels(userId, slug, parsed.labelIds),
    milestoneId: yield* resultingMilestone(userId, slug, record, parsed)
  }

  const updated = yield* (yield* Issues).update(record.id, patch, { actorId: userId, changes: issueChanges(record, patch) })
  if (!updated) {
    // It went to the trash (or was purged) since requireLiveIssue looked.
    return yield* deletedConflict(team, record.number)
  }
  yield* publish(team, 'issue', updated.number)
  const textChanged = updated.title !== record.title || updated.description !== record.description
  yield* tellHooks(hooks => hooks.onUpdated(hookEvent(team, updated, slug, userId), { textChanged }), updated.id)
  return toIssue(team, updated)
})

export const getIssueTimeline = Effect.fn('issues.timeline')(function* (userId: string, slug: string, identifier: string) {
  const { record } = yield* requireIssue(userId, slug, identifier)
  const [activity, comments] = yield* Effect.all([
    (yield* Issues).listActivity(record.id),
    (yield* Comments).listByIssue(record.id)
  ], { concurrency: 'unbounded' })
  return buildTimeline(record, activity, comments)
})

export const addComment = Effect.fn('issues.addComment')(function* (userId: string, slug: string, identifier: string, input: Input<CommentInput>) {
  const { team, record } = yield* requireLiveIssue(userId, slug, identifier)
  const { body } = yield* input
  const comment = yield* (yield* Comments).create({ id: crypto.randomUUID(), issueId: record.id, authorId: userId, body })
  yield* publish(team, 'timeline', record.number)
  return comment
})

/** The comment, if it is on this issue and written by the user. */
const requireOwnComment = Effect.fn(function* (userId: string, slug: string, identifier: string, commentId: string) {
  const { team, record } = yield* requireLiveIssue(userId, slug, identifier)
  const comment = yield* (yield* Comments).find(record.id, commentId)
  if (!comment) {
    return yield* new NotFound({ message: 'Comment not found' })
  }
  if (comment.authorId !== userId) {
    return yield* new Forbidden({ message: 'Only the author can change this comment' })
  }
  return { team, record, comment }
})

export const updateComment = Effect.fn('issues.updateComment')(function* (userId: string, slug: string, identifier: string, commentId: string, input: Input<CommentInput>) {
  const { team, record, comment } = yield* requireOwnComment(userId, slug, identifier, commentId)
  const { body } = yield* input
  const updated = yield* (yield* Comments).update(comment.id, body)
  if (!updated) {
    return yield* new NotFound({ message: 'Comment not found' })
  }
  yield* publish(team, 'timeline', record.number)
  return updated
})

export const deleteComment = Effect.fn('issues.deleteComment')(function* (userId: string, slug: string, identifier: string, commentId: string) {
  const { team, record, comment } = yield* requireOwnComment(userId, slug, identifier, commentId)
  yield* (yield* Comments).delete(comment.id)
  yield* publish(team, 'timeline', record.number)
})

export { TRASH_DAYS }

/**
 * Moves an issue to the trash. Any team member may, as with every other change.
 * Deleting one that is already there returns it unchanged.
 */
export const deleteIssue = Effect.fn('issues.delete')(function* (userId: string, slug: string, identifier: string) {
  const { team, record } = yield* requireWritableIssue(userId, slug, identifier)
  const trashed = record.deletedAt === null ? yield* (yield* Issues).trash(record.id, userId) : undefined
  if (trashed) {
    yield* publish(team, 'issue', trashed.number)
  }
  return toIssue(team, trashed ?? record)
})

/** Takes an issue out of the trash, sub-issues and all. Restoring one that isn't there returns it unchanged. */
export const restoreIssue = Effect.fn('issues.restore')(function* (userId: string, slug: string, identifier: string) {
  const { team, record } = yield* requireWritableIssue(userId, slug, identifier)
  const restored = record.deletedAt === null ? undefined : yield* (yield* Issues).restore(record.id)
  if (restored) {
    yield* publish(team, 'issue', restored.number)
  }
  return toIssue(team, restored ?? record)
})

const requireMembership = Effect.fn(function* (userId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, userId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

/** A project's issues, outside the trash, from every team the user is in. */
export const listProjectIssues = Effect.fn('issues.listByProject')(function* (userId: string, slug: string, projectId: string) {
  const membership = yield* requireMembership(userId, slug)
  const workspaces = yield* Workspaces
  const [projects, teams] = yield* Effect.all([
    workspaces.listProjects(membership.workspace.id),
    workspaces.listTeamsWithStates(membership.workspace.id, userId)
  ], { concurrency: 'unbounded' })
  if (!projects.some(project => project.id === projectId)) {
    return yield* new NotFound({ message: 'Project not found' })
  }
  const teamById = new Map(teams.map(team => [team.id, team]))
  const records = yield* (yield* Issues).listByProject(projectId, teams.map(team => team.id))
  return records.map(record => toIssue(teamById.get(record.teamId)!, record))
})

/** The trash of every team the user is in, most recently deleted first. */
export const listDeletedIssues = Effect.fn('issues.listDeleted')(function* (userId: string, slug: string) {
  const membership = yield* requireMembership(userId, slug)
  const teams = yield* (yield* Workspaces).listTeamsWithStates(membership.workspace.id, userId)
  const teamById = new Map(teams.map(team => [team.id, team]))
  const records = yield* (yield* Issues).listDeleted(teams.map(team => team.id))
  return records.map(record => toIssue(teamById.get(record.teamId)!, record))
})

/** Deletes for good what has been in the trash longer than TRASH_DAYS. Their numbers stay used. */
export const purgeDeletedIssues = Effect.fn('issues.purgeDeleted')(function* () {
  const now = yield* Clock.currentTimeMillis
  return yield* (yield* Issues).purgeDeletedBefore(now - TRASH_DAYS * 86_400_000)
})

/**
 * The topics a member may follow in a workspace: one per team they belong to, and the
 * workspace's own (labels, projects). Non-members get not_found.
 */
export const listEventTopics = Effect.fn('issues.eventTopics')(function* (userId: string, slug: string) {
  const membership = yield* requireMembership(userId, slug)
  const teams = yield* (yield* Workspaces).listTeamsWithStates(membership.workspace.id, userId)
  return {
    topics: [...teams.map(team => teamTopic(team.id)), workspaceTopic(membership.workspace.id)],
    // Leaving or being removed ends the stream, so nothing more reaches them.
    revokedTopic: membershipTopic(membership.workspace.id, userId)
  }
})
