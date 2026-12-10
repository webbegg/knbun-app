import { invalid, notFound } from '#layers/core/shared/errors'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import { createIssueSchema, issueIdentifier, parseIssueIdentifier, updateIssueSchema } from '../../shared/domain'
import type { CreateIssueInput, UpdateIssueInput } from '../../shared/domain'
import type { Issue } from '../../shared/types'
import type { IssueRecord, IssueRepository } from '../domain/ports'

export interface IssueDeps {
  workspaces: WorkspaceRepository
  issues: IssueRepository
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

  const defaultState = team.states[0]
  if (!defaultState) {
    throw invalid('This team has no workflow states')
  }
  const record = await deps.issues.create({
    id: crypto.randomUUID(),
    teamId: team.id,
    title: data.title,
    description: data.description ?? '',
    stateId: data.stateId ?? defaultState.id,
    priority: data.priority,
    assigneeId: data.assigneeId ?? null,
    creatorId: userId
  })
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

  const updated = await deps.issues.update(record.id, patch)
  if (!updated) {
    throw notFound('Issue not found')
  }
  return toIssue(team, updated)
}
