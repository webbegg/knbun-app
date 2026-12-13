import { Cause, Context, Effect, Layer, Schema, SchemaIssue } from 'effect'
import { McpProtocol, McpServer, Tool, Toolkit } from 'effect/ai'
import { DomainError, Invalid, invalid, isDomainFailure, NotFound } from '#layers/core/shared/errors'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import { compareIssues, PRIORITIES, CreateIssuePayload, UpdateIssuePayload, withoutUndefined } from '#layers/issues/shared/domain'
import { CommentPayload } from '#layers/issues/shared/detail'
import type { Issue, IssueActivity, TimelineEntry } from '#layers/issues/shared/types'
import type { Comments, IssueEvents, Issues } from '#layers/issues/server/domain/ports'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import { addComment, createIssue, deleteIssue, getIssue, getIssueTimeline, listProjectIssues, listTeamIssues, restoreIssue, TRASH_DAYS, updateIssue } from '#layers/issues/server/usecases/issues'
import { getProject, listProjectUpdates, postProjectUpdate } from '#layers/projects/server/usecases/projects'
import type { ProjectMilestones, Projects, ProjectUpdates } from '#layers/projects/server/domain/ports'
import { issuesProgress, PROJECT_HEALTHS, ProjectUpdatePayload, UPDATES_PER_PROJECT_MAX } from '#layers/projects/shared/projects'
import type { ProjectHealth } from '#layers/projects/shared/projects'
import { getWorkspaceShell, listMyWorkspaces } from '#layers/workspace/server/usecases/workspace'
import type { Workspaces } from '#layers/workspace/server/domain/ports'
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import type { TeamWithStates, WorkspaceShell } from '#layers/workspace/shared/types'
import { createVocabulary } from './vocabulary'
import type { Vocabulary } from './vocabulary'

/**
 * The agent (or person) whose bearer token is on the current MCP request. Every tool acts
 * as them. Provided per request by `makeMcpHandler`, never captured by a session.
 */
export class McpUser extends Context.Service<McpUser, { readonly userId: string }>()('knbun/agents/McpUser') {}

/** A tool's expected failure: its message is the `isError` result the model reads. */
export class ToolFailure extends Schema.TaggedError<ToolFailure>()('ToolFailure', { message: Schema.String }) {}

/** What the tools read and write through: the domains' ports over the core services. */
export type McpToolServices = Workspaces | Issues | Comments | Projects | ProjectUpdates | ProjectMilestones | Events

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

export const INSTRUCTIONS = `knbun is an issue tracker. You are a member of one workspace, and every change you make is recorded under your name and shown live to the team.
Refer to things by name: teams by key (e.g. "AR"), issues by identifier ("AR-12"), statuses by name ("In Progress") or kind ("started"), people by name or "me", labels and projects by name ("Bug", "Launch").
A good loop: next_task to pick up work, update_issue to set it "In Progress", add_comment to report progress or questions, then set it "Done".
For projects, get_project shows status, progress and health; post_project_update reports how one is going (on track, at risk or off track).
Use get_workspace to see teams, statuses, members, labels and projects; list_issues to browse; create_issue to file follow-ups (use parent for sub-issues).`

const OPEN_STATE_TYPES = new Set(['backlog', 'unstarted', 'started'])
/** Order in which next_task looks for work: finish what's started before starting something new. */
const NEXT_TASK_ORDER = ['started', 'unstarted', 'backlog'] as const

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** Validates `input` as the API does; an invalid one fails listing each problem as `path: message`. */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(withoutUndefined(input), { errors: 'all' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

/**
 * Runs a tool: its value as pretty-printed JSON text (a string as is). Expected failures,
 * typed or thrown by the vocabulary, become answers the model can act on; anything else is
 * logged and stays opaque.
 */
const answer = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, ToolFailure, R> => effect.pipe(
  Effect.map(value => typeof value === 'string' ? value : JSON.stringify(value, null, 2)),
  Effect.catchCause((cause) => {
    const error = Cause.squash(cause)
    if (error instanceof DomainError || isDomainFailure(error)) {
      return Effect.fail(new ToolFailure({ message: error.message }))
    }
    return Effect.logError('[mcp] tool failed', cause).pipe(Effect.andThen(Effect.fail(new ToolFailure({ message: 'Internal error' }))))
  })
)

const text = (description: string) => Schema.String.annotate({ description })
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)
const assigneeInput = Schema.NullOr(Schema.String).annotate({ description: '"me", a team member\'s name, or null / "none" for nobody' })
const priorityInput = Schema.Union([Schema.String, Schema.Int]).annotate({ description: `One of: ${PRIORITIES.map(p => p.label).join(', ')} (or 0-4)` })
const teamInput = text('Team key; optional when the workspace has one team')

const tool = <const Name extends string, P extends Schema.Top = typeof Tool.EmptyParams>(name: Name, options: {
  title: string
  description: string
  parameters?: P
  readOnly?: boolean
  destructive?: boolean
  idempotent?: boolean
}) => {
  const made = Tool.make(name, {
    description: options.description,
    parameters: options.parameters ?? Tool.EmptyParams as unknown as P,
    success: Schema.String,
    failure: ToolFailure,
    dependencies: [McpUser]
  }).annotate(Tool.Title, options.title)
  // Unset hints keep MCP's defaults (and Effect's): not read-only, destructive, not idempotent.
  const readOnly = options.readOnly ? made.annotate(Tool.Readonly, true) : made
  const destructive = options.destructive ? readOnly.annotate(Tool.Destructive, true) : readOnly
  return options.idempotent ? destructive.annotate(Tool.Idempotent, true) : destructive
}

export const KnbunTools = Toolkit.make(
  tool('get_workspace', {
    title: 'Workspace overview',
    description: 'Your workspace: its teams (keys, statuses, members), the priority scale, the labels and the projects. Call this first to learn the names other tools accept.',
    readOnly: true
  }),
  tool('list_issues', {
    title: 'List issues',
    description: 'Issues of a team, most urgent first. Open issues only unless you pass status or include_closed.',
    parameters: Schema.Struct({
      team: optional(teamInput),
      status: optional(Schema.Array(Schema.String).annotate({ description: 'Only these statuses (names or kinds such as "started")' })),
      assignee: optional(assigneeInput),
      label: optional(text('Only issues with this label')),
      project: optional(Schema.NullOr(Schema.String).annotate({ description: 'Only issues in this project (null / "none": in no project)' })),
      include_closed: optional(Schema.Boolean.annotate({ description: 'Also list completed and canceled issues' })),
      limit: optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })).annotate({ description: 'Default 50' }))
    }),
    readOnly: true
  }),
  tool('get_issue', {
    title: 'Read an issue',
    description: 'An issue with its description, sub-issues and full timeline (changes and comments).',
    parameters: Schema.Struct({ identifier: text('e.g. "AR-12"') }),
    readOnly: true
  }),
  tool('next_task', {
    title: 'Next task',
    description: 'The issue you should work on next: your started issues first, then the most urgent one assigned to you that is not started.',
    parameters: Schema.Struct({
      label: optional(text('Only consider issues with this label')),
      project: optional(text('Only consider issues in this project'))
    }),
    readOnly: true
  }),
  tool('create_issue', {
    title: 'Create an issue',
    description: 'Files a new issue. Returns it with its identifier.',
    parameters: Schema.Struct({
      team: optional(teamInput),
      title: Schema.String,
      description: optional(text('Markdown')),
      status: optional(text('Defaults to the team\'s first status')),
      priority: optional(priorityInput),
      assignee: optional(assigneeInput),
      parent: optional(text('Identifier of the parent issue, to make this a sub-issue')),
      labels: optional(Schema.Array(Schema.String).annotate({ description: 'Label names' })),
      project: optional(text('Project name'))
    })
  }),
  tool('update_issue', {
    title: 'Update an issue',
    description: 'Changes any of title, description, status, priority, assignee, parent, labels, project or milestone. Only the fields you pass change.',
    parameters: Schema.Struct({
      identifier: Schema.String,
      title: optional(Schema.String),
      description: optional(text('Markdown; replaces the whole description')),
      status: optional(Schema.String),
      priority: optional(priorityInput),
      assignee: optional(assigneeInput),
      parent: optional(Schema.NullOr(Schema.String).annotate({ description: 'Parent identifier, or null to detach' })),
      labels: optional(Schema.Array(Schema.String).annotate({ description: 'Label names; replaces all the labels ([] removes them)' })),
      add_labels: optional(Schema.Array(Schema.String).annotate({ description: 'Label names to add, keeping the others' })),
      remove_labels: optional(Schema.Array(Schema.String).annotate({ description: 'Label names to remove' })),
      project: optional(Schema.NullOr(Schema.String).annotate({ description: 'Project name, or null to take it out of its project' })),
      milestone: optional(Schema.NullOr(Schema.String).annotate({ description: 'A milestone of the issue\'s project (after any project change), or null. Changing the project without one clears it.' }))
    }),
    idempotent: true
  }),
  tool('delete_issue', {
    title: 'Delete an issue',
    description: `Moves an issue to the trash: it leaves every list and can't be changed, but restore_issue brings it back for ${TRASH_DAYS} days. Its number is never reused.`,
    parameters: Schema.Struct({ identifier: Schema.String }),
    destructive: true,
    idempotent: true
  }),
  tool('restore_issue', {
    title: 'Restore a deleted issue',
    description: 'Takes an issue out of the trash, with its sub-issues and history as they were.',
    parameters: Schema.Struct({ identifier: Schema.String }),
    idempotent: true
  }),
  tool('add_comment', {
    title: 'Comment on an issue',
    description: 'Adds a Markdown comment, e.g. progress, findings or a question for the team.',
    parameters: Schema.Struct({ identifier: Schema.String, body: text('Markdown') })
  }),
  tool('get_project', {
    title: 'Project details',
    description: `One project: status, lead, members, target date, progress (issues of your teams), health, its milestones with their progress, and its latest ${PROJECT_UPDATES_SHOWN} updates, newest first.`,
    parameters: Schema.Struct({ project: text('Project name') }),
    readOnly: true
  }),
  tool('post_project_update', {
    title: 'Post a project update',
    description: 'Tells the team how a project is going. The newest update sets the project\'s health.',
    parameters: Schema.Struct({
      project: text('Project name'),
      health: text(`One of: ${PROJECT_HEALTHS.map(h => h.label).join(', ')}`),
      body: text('Markdown: what changed, what\'s next, what\'s in the way')
    })
  })
)

type Services = McpToolServices | IssueEvents | LiveUpdates

/** The caller's workspace, and the names in it. Read per call, so renames and new members show up at once. */
const load = Effect.fn('mcp.load')(function* (userId: string) {
  const [first, ...others] = yield* listMyWorkspaces(userId)
  if (!first) {
    return yield* new Invalid({ message: 'You are not a member of any workspace' })
  }
  if (others.length > 0) {
    return yield* new Invalid({ message: 'This token belongs to a member of several workspaces; agents must belong to exactly one' })
  }
  const shell = yield* getWorkspaceShell(userId, first.slug)
  return { shell, vocab: createVocabulary(shell, userId), slug: first.slug }
})

const teamIssues = (userId: string, slug: string, team: TeamWithStates) => Effect.map(
  listTeamIssues(userId, slug, team.key),
  all => ({ all, identifiers: new Map(all.map(i => [i.id, i.identifier])) })
)

function teamOf(shell: WorkspaceShell, identifier: string): Effect.Effect<TeamWithStates, NotFound> {
  const key = identifier.split('-')[0] ?? ''
  const team = shell.teams.find(t => t.key.toLowerCase() === key.toLowerCase())
  return team ? Effect.succeed(team) : Effect.fail(new NotFound({ message: 'Issue not found' }))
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

const details = Effect.fn('mcp.details')(function* (userId: string, slug: string, vocab: Vocabulary, team: TeamWithStates, issue: Issue) {
  const [{ all, identifiers }, timeline] = yield* Effect.all([
    teamIssues(userId, slug, team),
    getIssueTimeline(userId, slug, issue.identifier)
  ], { concurrency: 'unbounded' })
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
})

const parentId = Effect.fn('mcp.parentId')(function* (userId: string, slug: string, team: TeamWithStates, parent: string | null | undefined) {
  if (parent === undefined || parent === null) {
    return parent
  }
  const found = yield* getIssue(userId, slug, parent.toUpperCase())
  if (found.teamId !== team.id) {
    return yield* new Invalid({ message: 'A sub-issue must be in the same team as its parent' })
  }
  return found.id
})

/** The tools' handlers, each acting as the request's `McpUser` over the services they were built with. */
export const KnbunToolsLive = KnbunTools.toLayer(Effect.gen(function* () {
  const services = yield* Effect.context<McpToolServices>()
  // MCP clients have no tab, so their changes reach every open stream (origin null).
  const runtime = Layer.mergeAll(issueEventsOn(null), liveUpdatesOn(null)).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  const asUser = <A, E>(use: (userId: string) => Effect.Effect<A, E, Services>) =>
    answer(Effect.flatMap(McpUser, user => use(user.userId)).pipe(Effect.provide(runtime)))

  return {
    get_workspace: () => asUser(userId => Effect.gen(function* () {
      const { shell, vocab } = yield* load(userId)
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
    })),

    list_issues: args => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const team = vocab.team(args.team)
      const statusIds = args.status?.map(s => vocab.status(team, s))
      const assigneeId = args.assignee === undefined ? undefined : vocab.assignee(team, args.assignee)
      const labelId = args.label === undefined ? undefined : vocab.labels([args.label])[0]
      const projectId = args.project === undefined ? undefined : vocab.project(args.project)
      const typeOf = new Map(team.states.map(s => [s.id, s.type]))
      const { all, identifiers } = yield* teamIssues(userId, slug, team)
      const matching = all
        .filter(i => statusIds ? statusIds.includes(i.stateId) : args.include_closed || OPEN_STATE_TYPES.has(typeOf.get(i.stateId) ?? ''))
        .filter(i => assigneeId === undefined || i.assigneeId === assigneeId)
        .filter(i => labelId === undefined || i.labelIds.includes(labelId))
        .filter(i => projectId === undefined || i.projectId === projectId)
        .sort((a, b) => compareIssues(a, b) || a.number - b.number)
      const limit = args.limit ?? 50
      return { team: shell.teams.length > 1 ? team.key : undefined, total: matching.length, issues: matching.slice(0, limit).map(i => vocab.describe(i, identifiers)) }
    })),

    get_issue: ({ identifier }) => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const id = identifier.trim().toUpperCase()
      const team = yield* teamOf(shell, id)
      return yield* details(userId, slug, vocab, team, yield* getIssue(userId, slug, id))
    })),

    next_task: args => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const labelId = args.label === undefined ? undefined : vocab.labels([args.label])[0]!
      const projectId = args.project === undefined ? undefined : vocab.project(args.project)
      const mine: { issue: Issue, team: TeamWithStates, rank: number }[] = []
      // Archived teams' issues can't be worked on.
      for (const team of shell.teams.filter(t => !t.archived)) {
        const typeOf = new Map(team.states.map(s => [s.id, s.type]))
        for (const issue of (yield* teamIssues(userId, slug, team)).all) {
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
      return yield* details(userId, slug, vocab, next.team, next.issue)
    })),

    create_issue: args => asUser(userId => Effect.gen(function* () {
      const { vocab, slug } = yield* load(userId)
      const team = vocab.team(args.team)
      const input = {
        title: args.title,
        description: args.description,
        stateId: args.status === undefined ? undefined : vocab.status(team, args.status),
        priority: args.priority === undefined ? undefined : vocab.priority(args.priority),
        assigneeId: args.assignee === undefined ? undefined : vocab.assignee(team, args.assignee),
        parentId: yield* parentId(userId, slug, team, args.parent),
        labelIds: args.labels === undefined ? undefined : vocab.labels(args.labels),
        projectId: args.project === undefined ? undefined : vocab.project(args.project)
      }
      const created = yield* createIssue(userId, slug, team.key, decode(CreateIssuePayload, input))
      return vocab.describe(created, (yield* teamIssues(userId, slug, team)).identifiers)
    })),

    update_issue: args => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const id = args.identifier.trim().toUpperCase()
      const team = yield* teamOf(shell, id)
      let labelIds: string[] | undefined
      if (args.labels !== undefined || args.add_labels !== undefined || args.remove_labels !== undefined) {
        const base = args.labels === undefined ? (yield* getIssue(userId, slug, id)).labelIds : vocab.labels(args.labels)
        const removed = new Set(vocab.labels(args.remove_labels ?? []))
        labelIds = [...new Set([...base, ...vocab.labels(args.add_labels ?? [])])].filter(labelId => !removed.has(labelId))
      }
      const projectId = args.project === undefined ? undefined : vocab.project(args.project)
      let milestoneId: string | null | undefined
      if (args.milestone !== undefined) {
        milestoneId = vocab.milestone(projectId === undefined ? (yield* getIssue(userId, slug, id)).projectId : projectId, args.milestone)
      }
      const input = {
        title: args.title,
        description: args.description,
        stateId: args.status === undefined ? undefined : vocab.status(team, args.status),
        priority: args.priority === undefined ? undefined : vocab.priority(args.priority),
        assigneeId: args.assignee === undefined ? undefined : vocab.assignee(team, args.assignee),
        parentId: yield* parentId(userId, slug, team, args.parent),
        labelIds,
        projectId,
        milestoneId
      }
      const updated = yield* updateIssue(userId, slug, id, decode(UpdateIssuePayload, input))
      return vocab.describe(updated, (yield* teamIssues(userId, slug, team)).identifiers)
    })),

    delete_issue: ({ identifier }) => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const id = identifier.trim().toUpperCase()
      const team = yield* teamOf(shell, id)
      const deleted = yield* deleteIssue(userId, slug, id)
      return { ...vocab.describe(deleted, (yield* teamIssues(userId, slug, team)).identifiers), deleted: true }
    })),

    restore_issue: ({ identifier }) => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const id = identifier.trim().toUpperCase()
      const team = yield* teamOf(shell, id)
      const restored = yield* restoreIssue(userId, slug, id)
      return { ...vocab.describe(restored, (yield* teamIssues(userId, slug, team)).identifiers), deleted: false }
    })),

    add_comment: ({ identifier, body }) => asUser(userId => Effect.gen(function* () {
      const { slug } = yield* load(userId)
      const id = identifier.trim().toUpperCase()
      const comment = yield* addComment(userId, slug, id, decode(CommentPayload, { body }))
      return { commented: id, at: new Date(comment.createdAt).toISOString() }
    })),

    get_project: ({ project: name }) => asUser(userId => Effect.gen(function* () {
      const { shell, vocab, slug } = yield* load(userId)
      const id = vocab.project(name)
      if (!id) {
        return yield* new Invalid({ message: 'Name a project' })
      }
      const [project, updates, projectIssues] = yield* Effect.all([
        getProject(userId, slug, id),
        listProjectUpdates(userId, slug, id),
        listProjectIssues(userId, slug, id)
      ], { concurrency: 'unbounded' })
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
    })),

    post_project_update: args => asUser(userId => Effect.gen(function* () {
      const { vocab, slug } = yield* load(userId)
      const id = vocab.project(args.project)
      if (!id) {
        return yield* new Invalid({ message: 'Name a project' })
      }
      const data = yield* decode(ProjectUpdatePayload, { health: healthOf(args.health), body: args.body })
      const update = yield* postProjectUpdate(userId, slug, id, data, UPDATES_PER_PROJECT_MAX)
      return { posted: vocab.projectName(id), health: healthLabel(update.health), at: new Date(update.createdAt).toISOString() }
    }))
  }
}))

/** The protocol revisions /mcp speaks (D23): every stateful one Effect has, newest first. */
export const MCP_PROTOCOLS = [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26, McpProtocol.v2024_11_05] as const

/**
 * The MCP endpoint at `/mcp` as an HttpRouter layer: one long-lived server with in-memory
 * sessions (at most `maxSessions`, least recently used idle ones evicted; `makeMcpHandler`
 * ends them first, so that bound is a backstop). Sessions end by DELETE, which only
 * `makeMcpHandler` sends (clients get 405). Its tools need
 * `McpUser` on each request (see `makeMcpHandler`) and `McpToolServices` from the app.
 */
export const mcpServerLayer = (options: { maxSessions: number }) => McpServer.layerHttp({
  name: 'knbun',
  version: '1.0.0',
  instructions: INSTRUCTIONS,
  path: '/mcp',
  protocols: MCP_PROTOCOLS,
  maxSessions: options.maxSessions,
  allowSessionTermination: true,
  registrations: McpServer.toolkit(KnbunTools).pipe(Layer.provide(KnbunToolsLive))
})
