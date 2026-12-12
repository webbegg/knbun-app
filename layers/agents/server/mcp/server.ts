import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z, ZodError } from 'zod'
import { DomainError, invalid } from '#layers/core/shared/errors'
import { PRIORITIES, compareIssues } from '#layers/issues/shared/domain'
import type { Issue, IssueActivity, TimelineEntry } from '#layers/issues/shared/types'
import { addComment, createIssue, deleteIssue, getIssue, getIssueTimeline, listProjectIssues, listTeamIssues, restoreIssue, TRASH_DAYS, updateIssue } from '#layers/issues/server/usecases/facades'
import type { IssueDeps } from '#layers/issues/server/usecases/facades'
import { getProject, listProjectUpdates, postProjectUpdate } from '#layers/projects/server/usecases/projects'
import type { ProjectDeps } from '#layers/projects/server/usecases/projects'
import { issuesProgress, PROJECT_HEALTHS } from '#layers/projects/shared/projects'
import type { ProjectHealth } from '#layers/projects/shared/projects'
import { getWorkspaceShell, listMyWorkspaces } from '#layers/workspace/server/usecases/facades'
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import type { TeamWithStates, WorkspaceShell } from '#layers/workspace/shared/types'
import { createVocabulary } from './vocabulary'
import type { Vocabulary } from './vocabulary'

export interface McpContext {
  /** The agent (or person) the bearer token belongs to. Every tool acts as them. */
  userId: string
  issues: IssueDeps
  projects: ProjectDeps
}

/** How many updates get_project returns, newest first. */
const PROJECT_UPDATES_SHOWN = 10

const healthLabel = (health: ProjectHealth | null) => PROJECT_HEALTHS.find(h => h.value === health)?.label ?? null

/** A health by label ("At risk"), value ("at_risk") or loosely ("at risk"), in any case. */
function healthOf(value: string): ProjectHealth {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_')
  const found = PROJECT_HEALTHS.find(h => h.value === key)
  if (!found) {
    throw invalid(`Unknown health "${value.trim()}". Use one of: ${PROJECT_HEALTHS.map(h => h.label).join(', ')}`)
  }
  return found.value
}

const INSTRUCTIONS = `knbun is an issue tracker. You are a member of one workspace, and every change you make is recorded under your name and shown live to the team.
Refer to things by name: teams by key (e.g. "AR"), issues by identifier ("AR-12"), statuses by name ("In Progress") or kind ("started"), people by name or "me", labels and projects by name ("Bug", "Launch").
A good loop: next_task to pick up work, update_issue to set it "In Progress", add_comment to report progress or questions, then set it "Done".
For projects, get_project shows status, progress and health; post_project_update reports how one is going (on track, at risk or off track).
Use get_workspace to see teams, statuses, members, labels and projects; list_issues to browse; create_issue to file follow-ups (use parent for sub-issues).`

const OPEN_STATE_TYPES = new Set(['backlog', 'unstarted', 'started'])
/** Order in which next_task looks for work: finish what's started before starting something new. */
const NEXT_TASK_ORDER = ['started', 'unstarted', 'backlog'] as const

const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
})

/** Turns expected failures into answers the model can act on; anything else stays opaque. */
async function answer(run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return text(await run())
  } catch (error) {
    if (error instanceof DomainError) {
      return { isError: true, content: [{ type: 'text', text: error.message }] }
    }
    if (error instanceof ZodError) {
      return { isError: true, content: [{ type: 'text', text: error.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') }] }
    }
    console.error('[mcp] tool failed', error)
    return { isError: true, content: [{ type: 'text', text: 'Internal error' }] }
  }
}

const assigneeInput = z.string().nullable().describe('"me", a team member\'s name, or null / "none" for nobody')
const priorityInput = z.union([z.string(), z.number().int()]).describe(`One of: ${PRIORITIES.map(p => p.label).join(', ')} (or 0-4)`)

export function createKnbunMcpServer({ userId, issues, projects }: McpContext): McpServer {
  const workspaceDeps = { workspaces: issues.workspaces }

  /** The caller's workspace, and the names in it. Read per call, so renames and new members show up at once. */
  async function load(): Promise<{ shell: WorkspaceShell, vocab: Vocabulary, slug: string }> {
    const [first, ...others] = await listMyWorkspaces(workspaceDeps, userId)
    if (!first) {
      throw invalid('You are not a member of any workspace')
    }
    if (others.length > 0) {
      throw invalid('This token belongs to a member of several workspaces; agents must belong to exactly one')
    }
    const shell = await getWorkspaceShell(workspaceDeps, userId, first.slug)
    return { shell, vocab: createVocabulary(shell, userId), slug: first.slug }
  }

  async function teamIssues(slug: string, team: TeamWithStates) {
    const all = await listTeamIssues(issues, userId, slug, team.key)
    return { all, identifiers: new Map(all.map(i => [i.id, i.identifier])) }
  }

  function teamOf(shell: WorkspaceShell, identifier: string): TeamWithStates {
    const key = identifier.split('-')[0] ?? ''
    const team = shell.teams.find(t => t.key.toLowerCase() === key.toLowerCase())
    if (!team) {
      throw new DomainError('not_found', 'Issue not found')
    }
    return team
  }

  function activityText(vocab: Vocabulary, entry: IssueActivity, identifiers: ReadonlyMap<string, string>): string {
    const priority = (value: string | null) => PRIORITIES.find(p => String(p.value) === value)?.label ?? 'No priority'
    switch (entry.field) {
      case 'state':
        return `changed status from ${entry.from ? vocab.stateName(entry.from) : 'none'} to ${entry.to ? vocab.stateName(entry.to) : 'none'}`
      case 'priority':
        return `changed priority from ${priority(entry.from)} to ${priority(entry.to)}`
      case 'assignee':
        return entry.to ? `assigned it to ${vocab.memberName(entry.to)}` : 'removed the assignee'
      case 'title':
        return `renamed it to "${entry.to}"`
      case 'parent':
        return entry.to ? `made it a sub-issue of ${identifiers.get(entry.to) ?? 'another issue'}` : 'removed the parent issue'
      case 'label': {
        const name = vocab.labelName(entry.to ?? entry.from ?? '')
        return `${entry.to ? 'added' : 'removed'} ${name ? `the label ${name}` : 'a deleted label'}`
      }
      case 'project': {
        const project = (id: string) => vocab.projectName(id) ? `the project ${vocab.projectName(id)}` : 'a deleted project'
        return entry.to ? `moved it to ${project(entry.to)}` : `removed it from ${project(entry.from ?? '')}`
      }
      case 'milestone': {
        const milestone = (id: string) => vocab.milestoneName(id) ? `the milestone ${vocab.milestoneName(id)}` : 'a deleted milestone'
        return entry.to ? `moved it to ${milestone(entry.to)}` : `removed it from ${milestone(entry.from ?? '')}`
      }
    }
  }

  function timelineItem(vocab: Vocabulary, entry: TimelineEntry, identifiers: ReadonlyMap<string, string>) {
    const at = new Date(entry.createdAt).toISOString()
    switch (entry.kind) {
      case 'created':
        return { at, by: vocab.memberName(entry.actorId), text: 'created the issue' }
      case 'activity':
        return { at, by: vocab.memberName(entry.actorId), text: activityText(vocab, entry, identifiers) }
      case 'comment':
        return { at, by: vocab.memberName(entry.authorId), text: `commented: ${entry.body}` }
    }
  }

  async function details(slug: string, vocab: Vocabulary, team: TeamWithStates, issue: Issue) {
    const [{ all, identifiers }, timeline] = await Promise.all([
      teamIssues(slug, team),
      getIssueTimeline(issues, userId, slug, issue.identifier)
    ])
    return {
      ...vocab.describe(issue, identifiers),
      ...issue.deletedAt === null
        ? {}
        : { deleted: true, deletedAt: new Date(issue.deletedAt).toISOString(), deletedBy: issue.deletedBy ? vocab.memberName(issue.deletedBy) : null },
      team: team.key,
      description: issue.description,
      subIssues: all.filter(i => i.parentId === issue.id).map(i => vocab.describe(i, identifiers)),
      timeline: timeline.map(entry => timelineItem(vocab, entry, identifiers))
    }
  }

  async function parentId(slug: string, team: TeamWithStates, parent: string | null | undefined) {
    if (parent === undefined || parent === null) {
      return parent
    }
    const found = await getIssue(issues, userId, slug, parent.toUpperCase())
    if (found.teamId !== team.id) {
      throw invalid('A sub-issue must be in the same team as its parent')
    }
    return found.id
  }

  const server = new McpServer({ name: 'knbun', version: '1.0.0' }, { instructions: INSTRUCTIONS })

  server.registerTool('get_workspace', {
    title: 'Workspace overview',
    description: 'Your workspace: its teams (keys, statuses, members), the priority scale, the labels and the projects. Call this first to learn the names other tools accept.',
    annotations: { readOnlyHint: true }
  }, () => answer(async () => {
    const { shell, vocab } = await load()
    return {
      workspace: shell.workspace.name,
      you: vocab.memberName(userId),
      teams: shell.teams.map(team => ({
        key: team.key,
        name: team.name,
        // Read-only: its issues can be read but not changed.
        ...team.archived && { archived: true },
        statuses: team.states.map(s => ({ name: s.name, type: s.type })),
        members: shell.members.filter(m => team.memberIds.includes(m.id)).map(m => m.name)
      })),
      priorities: PRIORITIES.map(p => p.label),
      labels: shell.labels.map(l => l.name),
      projects: shell.projects.map(p => ({
        name: p.name,
        status: PROJECT_STATUSES.find(s => s.value === p.status)?.label ?? p.status,
        lead: p.leadId ? vocab.memberName(p.leadId) : null,
        targetDate: p.targetDate
      }))
    }
  }))

  server.registerTool('list_issues', {
    title: 'List issues',
    description: 'Issues of a team, most urgent first. Open issues only unless you pass status or include_closed.',
    inputSchema: {
      team: z.string().optional().describe('Team key; optional when the workspace has one team'),
      status: z.array(z.string()).optional().describe('Only these statuses (names or kinds such as "started")'),
      assignee: assigneeInput.optional(),
      label: z.string().optional().describe('Only issues with this label'),
      project: z.string().nullable().optional().describe('Only issues in this project (null / "none": in no project)'),
      include_closed: z.boolean().optional().describe('Also list completed and canceled issues'),
      limit: z.number().int().min(1).max(200).optional().describe('Default 50')
    },
    annotations: { readOnlyHint: true }
  }, args => answer(async () => {
    const { shell, vocab, slug } = await load()
    const team = vocab.team(args.team)
    const statusIds = args.status?.map(s => vocab.status(team, s))
    const assigneeId = args.assignee === undefined ? undefined : vocab.assignee(team, args.assignee)
    const labelId = args.label === undefined ? undefined : vocab.labels([args.label])[0]
    const projectId = args.project === undefined ? undefined : vocab.project(args.project)
    const typeOf = new Map(team.states.map(s => [s.id, s.type]))
    const { all, identifiers } = await teamIssues(slug, team)
    const matching = all
      .filter(i => statusIds ? statusIds.includes(i.stateId) : args.include_closed || OPEN_STATE_TYPES.has(typeOf.get(i.stateId) ?? ''))
      .filter(i => assigneeId === undefined || i.assigneeId === assigneeId)
      .filter(i => labelId === undefined || i.labelIds.includes(labelId))
      .filter(i => projectId === undefined || i.projectId === projectId)
      .sort((a, b) => compareIssues(a, b) || a.number - b.number)
    const limit = args.limit ?? 50
    return { team: shell.teams.length > 1 ? team.key : undefined, total: matching.length, issues: matching.slice(0, limit).map(i => vocab.describe(i, identifiers)) }
  }))

  server.registerTool('get_issue', {
    title: 'Read an issue',
    description: 'An issue with its description, sub-issues and full timeline (changes and comments).',
    inputSchema: { identifier: z.string().describe('e.g. "AR-12"') },
    annotations: { readOnlyHint: true }
  }, ({ identifier }) => answer(async () => {
    const { shell, vocab, slug } = await load()
    const id = identifier.trim().toUpperCase()
    const team = teamOf(shell, id)
    return details(slug, vocab, team, await getIssue(issues, userId, slug, id))
  }))

  server.registerTool('next_task', {
    title: 'Next task',
    description: 'The issue you should work on next: your started issues first, then the most urgent one assigned to you that is not started.',
    inputSchema: {
      label: z.string().optional().describe('Only consider issues with this label'),
      project: z.string().optional().describe('Only consider issues in this project')
    },
    annotations: { readOnlyHint: true }
  }, args => answer(async () => {
    const { shell, vocab, slug } = await load()
    const labelId = args.label === undefined ? undefined : vocab.labels([args.label])[0]!
    const projectId = args.project === undefined ? undefined : vocab.project(args.project)
    const mine: { issue: Issue, team: TeamWithStates, rank: number }[] = []
    // Archived teams' issues can't be worked on.
    for (const team of shell.teams.filter(t => !t.archived)) {
      const typeOf = new Map(team.states.map(s => [s.id, s.type]))
      for (const issue of (await teamIssues(slug, team)).all) {
        const rank = NEXT_TASK_ORDER.indexOf(typeOf.get(issue.stateId) as typeof NEXT_TASK_ORDER[number])
        if (issue.assigneeId === userId && rank >= 0 && (labelId === undefined || issue.labelIds.includes(labelId))
          && (projectId === undefined || issue.projectId === projectId)) {
          mine.push({ issue, team, rank })
        }
      }
    }
    mine.sort((a, b) => a.rank - b.rank || compareIssues(a.issue, b.issue) || a.issue.number - b.issue.number)
    const next = mine[0]
    if (!next && (labelId !== undefined || projectId !== undefined)) {
      const which = [
        labelId === undefined ? '' : `has the label ${vocab.labelName(labelId)}`,
        projectId === undefined ? '' : `is in the project ${projectId ? vocab.projectName(projectId) : 'none'}`
      ].filter(Boolean).join(' and ')
      return `Nothing assigned to you ${which}. Try next_task without it, or list_issues with the same filter.`
    }
    if (!next) {
      return 'Nothing is assigned to you. Use list_issues with assignee "none" to find unassigned work, and assign it to "me".'
    }
    return details(slug, vocab, next.team, next.issue)
  }))

  server.registerTool('create_issue', {
    title: 'Create an issue',
    description: 'Files a new issue. Returns it with its identifier.',
    inputSchema: {
      team: z.string().optional().describe('Team key; optional when the workspace has one team'),
      title: z.string(),
      description: z.string().optional().describe('Markdown'),
      status: z.string().optional().describe('Defaults to the team\'s first status'),
      priority: priorityInput.optional(),
      assignee: assigneeInput.optional(),
      parent: z.string().optional().describe('Identifier of the parent issue, to make this a sub-issue'),
      labels: z.array(z.string()).optional().describe('Label names'),
      project: z.string().optional().describe('Project name')
    }
  }, args => answer(async () => {
    const { vocab, slug } = await load()
    const team = vocab.team(args.team)
    const created = await createIssue(issues, userId, slug, team.key, {
      title: args.title,
      description: args.description,
      stateId: args.status === undefined ? undefined : vocab.status(team, args.status),
      priority: args.priority === undefined ? undefined : vocab.priority(args.priority),
      assigneeId: args.assignee === undefined ? undefined : vocab.assignee(team, args.assignee),
      parentId: await parentId(slug, team, args.parent),
      labelIds: args.labels === undefined ? undefined : vocab.labels(args.labels),
      projectId: args.project === undefined ? undefined : vocab.project(args.project)
    })
    return vocab.describe(created, (await teamIssues(slug, team)).identifiers)
  }))

  server.registerTool('update_issue', {
    title: 'Update an issue',
    description: 'Changes any of title, description, status, priority, assignee, parent, labels, project or milestone. Only the fields you pass change.',
    inputSchema: {
      identifier: z.string(),
      title: z.string().optional(),
      description: z.string().optional().describe('Markdown; replaces the whole description'),
      status: z.string().optional(),
      priority: priorityInput.optional(),
      assignee: assigneeInput.optional(),
      parent: z.string().nullable().optional().describe('Parent identifier, or null to detach'),
      labels: z.array(z.string()).optional().describe('Label names; replaces all the labels ([] removes them)'),
      add_labels: z.array(z.string()).optional().describe('Label names to add, keeping the others'),
      remove_labels: z.array(z.string()).optional().describe('Label names to remove'),
      project: z.string().nullable().optional().describe('Project name, or null to take it out of its project'),
      milestone: z.string().nullable().optional().describe('A milestone of the issue\'s project (after any project change), or null. Changing the project without one clears it.')
    },
    annotations: { idempotentHint: true }
  }, args => answer(async () => {
    const { shell, vocab, slug } = await load()
    const id = args.identifier.trim().toUpperCase()
    const team = teamOf(shell, id)
    let labelIds: string[] | undefined
    if (args.labels !== undefined || args.add_labels !== undefined || args.remove_labels !== undefined) {
      const base = args.labels === undefined ? (await getIssue(issues, userId, slug, id)).labelIds : vocab.labels(args.labels)
      const removed = new Set(vocab.labels(args.remove_labels ?? []))
      labelIds = [...new Set([...base, ...vocab.labels(args.add_labels ?? [])])].filter(labelId => !removed.has(labelId))
    }
    const projectId = args.project === undefined ? undefined : vocab.project(args.project)
    let milestoneId: string | null | undefined
    if (args.milestone !== undefined) {
      milestoneId = vocab.milestone(projectId === undefined ? (await getIssue(issues, userId, slug, id)).projectId : projectId, args.milestone)
    }
    const updated = await updateIssue(issues, userId, slug, id, {
      title: args.title,
      description: args.description,
      stateId: args.status === undefined ? undefined : vocab.status(team, args.status),
      priority: args.priority === undefined ? undefined : vocab.priority(args.priority),
      assigneeId: args.assignee === undefined ? undefined : vocab.assignee(team, args.assignee),
      parentId: await parentId(slug, team, args.parent),
      labelIds,
      projectId,
      milestoneId
    })
    return vocab.describe(updated, (await teamIssues(slug, team)).identifiers)
  }))

  server.registerTool('delete_issue', {
    title: 'Delete an issue',
    description: `Moves an issue to the trash: it leaves every list and can't be changed, but restore_issue brings it back for ${TRASH_DAYS} days. Its number is never reused.`,
    inputSchema: { identifier: z.string() },
    annotations: { destructiveHint: true, idempotentHint: true }
  }, ({ identifier }) => answer(async () => {
    const { shell, vocab, slug } = await load()
    const id = identifier.trim().toUpperCase()
    const team = teamOf(shell, id)
    const deleted = await deleteIssue(issues, userId, slug, id)
    return { ...vocab.describe(deleted, (await teamIssues(slug, team)).identifiers), deleted: true }
  }))

  server.registerTool('restore_issue', {
    title: 'Restore a deleted issue',
    description: 'Takes an issue out of the trash, with its sub-issues and history as they were.',
    inputSchema: { identifier: z.string() },
    annotations: { idempotentHint: true }
  }, ({ identifier }) => answer(async () => {
    const { shell, vocab, slug } = await load()
    const id = identifier.trim().toUpperCase()
    const team = teamOf(shell, id)
    const restored = await restoreIssue(issues, userId, slug, id)
    return { ...vocab.describe(restored, (await teamIssues(slug, team)).identifiers), deleted: false }
  }))

  server.registerTool('add_comment', {
    title: 'Comment on an issue',
    description: 'Adds a Markdown comment, e.g. progress, findings or a question for the team.',
    inputSchema: { identifier: z.string(), body: z.string().describe('Markdown') }
  }, ({ identifier, body }) => answer(async () => {
    const { slug } = await load()
    const comment = await addComment(issues, userId, slug, identifier.trim().toUpperCase(), { body })
    return { commented: identifier.trim().toUpperCase(), at: new Date(comment.createdAt).toISOString() }
  }))

  server.registerTool('get_project', {
    title: 'Project details',
    description: `One project: status, lead, members, target date, progress (issues of your teams), health, its milestones with their progress, and its latest ${PROJECT_UPDATES_SHOWN} updates, newest first.`,
    inputSchema: { project: z.string().describe('Project name') },
    annotations: { readOnlyHint: true }
  }, ({ project: name }) => answer(async () => {
    const { shell, vocab, slug } = await load()
    const id = vocab.project(name)
    if (!id) {
      throw invalid('Name a project')
    }
    const [project, updates, projectIssues] = await Promise.all([
      getProject(projects, userId, slug, id),
      listProjectUpdates(projects, userId, slug, id),
      listProjectIssues(issues, userId, slug, id)
    ])
    const stateType = new Map(shell.teams.flatMap(team => team.states.map(s => [s.id, s.type] as const)))
    const milestones = shell.milestones.filter(m => m.projectId === id).map((m) => {
      const progress = issuesProgress(projectIssues.filter(i => i.milestoneId === m.id), stateType)
      return { name: m.name, targetDate: m.targetDate, progress: `${progress.completed} of ${progress.total} issues completed` }
    })
    return {
      name: project.name,
      status: PROJECT_STATUSES.find(s => s.value === project.status)?.label ?? project.status,
      lead: project.leadId ? vocab.memberName(project.leadId) : null,
      members: project.memberIds.map(memberId => vocab.memberName(memberId)),
      targetDate: project.targetDate,
      progress: `${project.progress.completed} of ${project.progress.total} issues completed`,
      health: healthLabel(project.health),
      description: project.description,
      milestones,
      updates: updates.slice(0, PROJECT_UPDATES_SHOWN).map(u => ({
        at: new Date(u.createdAt).toISOString(),
        by: u.authorId ? vocab.memberName(u.authorId) : 'a former member',
        health: healthLabel(u.health),
        body: u.body
      }))
    }
  }))

  server.registerTool('post_project_update', {
    title: 'Post a project update',
    description: 'Tells the team how a project is going. The newest update sets the project\'s health.',
    inputSchema: {
      project: z.string().describe('Project name'),
      health: z.string().describe(`One of: ${PROJECT_HEALTHS.map(h => h.label).join(', ')}`),
      body: z.string().describe('Markdown: what changed, what\'s next, what\'s in the way')
    }
  }, args => answer(async () => {
    const { vocab, slug } = await load()
    const id = vocab.project(args.project)
    if (!id) {
      throw invalid('Name a project')
    }
    const update = await postProjectUpdate(projects, userId, slug, id, { health: healthOf(args.health), body: args.body })
    return { posted: vocab.projectName(id), health: healthLabel(update.health), at: new Date(update.createdAt).toISOString() }
  }))

  return server
}
