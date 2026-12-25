import { Effect } from 'effect'
import { NotFound } from '#layers/core/shared/errors'
import { PRIORITIES } from '#layers/issues/shared/domain'
import { ancestorsOfIssue } from '#layers/issues/shared/detail'
import { getIssue, listProjectIssues, listTeamIssues } from '#layers/issues/server/usecases/issues'
import { getProject, listProjectUpdates } from '#layers/projects/server/usecases/projects'
import { issuesProgress, PROJECT_HEALTHS } from '#layers/projects/shared/projects'
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import type { WorkspaceShell } from '#layers/workspace/shared/types'
import { listDocs } from '#layers/docs/server/usecases/docs'
import { effectiveGuidance } from '#layers/docs/shared/domain'
import type { DocSummary } from '#layers/docs/shared/domain'
import { boardBacklinks, listBoards } from '#layers/boards/server/usecases/boards'
import { asDomainFailures } from '#layers/boards/server/usecases/errors'
import { renderBriefing } from '../../shared/briefing'
import type { BriefingData, BriefingIssueTarget, BriefingProject, BriefingProjectTarget } from '../../shared/briefing'
import { createVocabulary } from '../mcp/vocabulary'

/** What a briefing is about: an issue by identifier, or a project by id. */
export type BriefingTarget = { issue: string } | { projectId: string }

const statusLabel = (status: string) => PROJECT_STATUSES.find(s => s.value === status)?.label ?? status
const priorityLabel = (priority: number) => PRIORITIES.find(p => p.value === priority)?.label ?? 'No priority'

const projectFacts = (shell: WorkspaceShell, projectId: string): BriefingProject | null => {
  const project = shell.projects.find(p => p.id === projectId)
  return project ? { name: project.name, status: statusLabel(project.status), repoUrl: project.repoUrl } : null
}

/** The documents in a scope (a project's, or the workspace's) and the guidance that applies there. */
const scopeDocs = Effect.fn('briefing.scopeDocs')(function* (userId: string, slug: string, projectId: string | null) {
  if (projectId === null) {
    const docs = yield* listDocs(userId, slug, { projectId: null })
    return { documents: docs, guidance: effectiveGuidance(docs, []) }
  }
  const [workspaceGuidance, docs] = yield* Effect.all([
    listDocs(userId, slug, { projectId: null, kind: 'guidance' }),
    listDocs(userId, slug, { projectId })
  ], { concurrency: 'unbounded' })
  return { documents: docs, guidance: effectiveGuidance(workspaceGuidance, docs) }
})

const docRefs = (docs: readonly DocSummary[]) => docs.map(d => ({ id: d.id, title: d.title, kind: d.kind, updatedAt: d.updatedAt }))

const issueTarget = Effect.fn('briefing.issue')(function* (userId: string, slug: string, shell: WorkspaceShell, identifier: string) {
  const vocab = createVocabulary(shell, userId)
  const issue = yield* getIssue(userId, slug, identifier.trim().toUpperCase())
  if (issue.deletedAt !== null) {
    return yield* new NotFound({ message: `${issue.identifier} is in the trash` })
  }
  const team = shell.teams.find(t => t.id === issue.teamId)
  const teamIssues = team ? yield* listTeamIssues(userId, slug, team.key) : []
  const target: BriefingIssueTarget = {
    kind: 'issue',
    identifier: issue.identifier,
    title: issue.title,
    state: team?.states.find(s => s.id === issue.stateId)?.name ?? 'Unknown',
    priority: priorityLabel(issue.priority),
    assignee: issue.assigneeId ? vocab.memberName(issue.assigneeId) : null,
    labels: issue.labelIds.flatMap(id => vocab.labelName(id) ?? []),
    description: issue.description,
    parents: ancestorsOfIssue(teamIssues, issue).chain.map(p => ({ identifier: p.identifier, title: p.title })),
    subIssues: teamIssues.filter(i => i.parentId === issue.id).map(i => ({
      identifier: i.identifier,
      title: i.title,
      state: team?.states.find(s => s.id === i.stateId)?.name ?? 'Unknown'
    })),
    project: issue.projectId ? projectFacts(shell, issue.projectId) : null
  }
  return { target, projectId: target.project ? issue.projectId : null, issueId: issue.id as string | null }
})

const projectTarget = Effect.fn('briefing.project')(function* (userId: string, slug: string, shell: WorkspaceShell, projectId: string) {
  const [project, updates, projectIssues] = yield* Effect.all([
    getProject(userId, slug, projectId),
    listProjectUpdates(userId, slug, projectId),
    listProjectIssues(userId, slug, projectId)
  ], { concurrency: 'unbounded' })
  const vocab = createVocabulary(shell, userId)
  const stateType = new Map(shell.teams.flatMap(team => team.states.map(s => [s.id, s.type] as const)))
  const latest = updates[0]
  const health = (value: string | null) => PROJECT_HEALTHS.find(h => h.value === value)?.label ?? null
  const target: BriefingProjectTarget = {
    kind: 'project',
    project: {
      name: project.name,
      status: statusLabel(project.status),
      repoUrl: project.repoUrl,
      lead: project.leadId ? vocab.memberName(project.leadId) : null,
      targetDate: project.targetDate,
      description: project.description,
      milestones: shell.milestones.filter(m => m.projectId === projectId).map((m) => {
        const progress = issuesProgress(projectIssues.filter(i => i.milestoneId === m.id), stateType)
        return { name: m.name, progress: `${progress.completed} of ${progress.total} issues completed` }
      }),
      latestUpdate: latest ? { health: health(latest.health), body: latest.body } : null
    }
  }
  return { target, projectId, issueId: null as string | null }
})

/**
 * The briefing for an issue or project as `userId` sees it (M2 S1): every consumer (MCP
 * `get_briefing`, `get_session_context`, the hook route) builds it here. An issue in the
 * trash, or one `userId` can't see, is `NotFound`.
 */
export const briefingFor = Effect.fn('briefing.for')(function* (
  userId: string,
  slug: string,
  target: BriefingTarget,
  { sessionId = null }: { sessionId?: string | null } = {}
) {
  const shell = yield* getWorkspaceShell(userId, slug)
  const { target: briefingTarget, projectId, issueId } = 'issue' in target
    ? yield* issueTarget(userId, slug, shell, target.issue)
    : yield* projectTarget(userId, slug, shell, target.projectId)
  const { documents, guidance } = yield* scopeDocs(userId, slug, projectId)
  // Phase 2 S7: the scope's boards, as documents fall back to the workspace's; an issue's backlinks.
  const boards = yield* asDomainFailures(listBoards(userId, slug, { projectId }))
  const backlinks = issueId === null ? [] : yield* asDomainFailures(boardBacklinks(userId, slug, 'issue', issueId))
  const data: BriefingData = {
    workspace: shell.workspace.name,
    target: briefingTarget,
    guidance,
    documents: docRefs(documents),
    boards: boards.map(b => ({ id: b.id, title: b.title })),
    backlinks,
    sessionId
  }
  return renderBriefing(data)
})
