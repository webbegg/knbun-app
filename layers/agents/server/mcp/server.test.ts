import { beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { labels, projectMembers, projectMilestones, projects } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/facades'
import { createCommentRepository } from '#layers/issues/server/infrastructure/comment-repository'
import { createIssueRepository } from '#layers/issues/server/infrastructure/issue-repository'
import type { IssueDeps } from '#layers/issues/server/usecases/facades'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { createProjectUpdateRepository } from '#layers/projects/server/infrastructure/project-update-repository'
import { createProjectMilestoneRepository } from '#layers/projects/server/infrastructure/project-milestone-repository'
import type { ProjectDeps } from '#layers/projects/server/usecases/facades'
import { createAgentRepository } from '../infrastructure/agent-repository'
import { createAgent } from '../usecases/facades'
import { createKnbunMcpServer } from './server'

type ToolResult = { isError?: boolean, content: { type: string, text: string }[] }

describe('knbun MCP server', () => {
  let client: Client
  let db: Db
  let published: string[]

  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args }) as ToolResult
    const text = result.content[0]?.text ?? ''
    return { isError: result.isError ?? false, text, json: () => JSON.parse(text) }
  }

  beforeEach(async () => {
    db = await createTestDb()
    const workspaces = createWorkspaceRepository(db)
    await db.insert(users).values({ id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
    const { workspace } = await createWorkspace({ workspaces }, 'ana', { name: 'Acme Rocket', slug: 'acme' })
    await db.insert(labels).values([
      { id: 'l-bug', workspaceId: workspace.id, name: 'Bug', color: '#eb5757' },
      { id: 'l-ui', workspaceId: workspace.id, name: 'UI', color: '#4ea7fc' }
    ])
    await db.insert(projects).values([
      { id: 'p-launch', workspaceId: workspace.id, name: 'Launch', status: 'started', leadId: 'ana', targetDate: '2027-03-31' },
      { id: 'p-beta', workspaceId: workspace.id, name: 'Beta', status: 'planned' }
    ])
    const { agent } = await createAgent(
      { agents: createAgentRepository(db), workspaces, tokens: { tokens: createTokenRepository(db) } },
      'ana', 'acme', { name: 'Claude' }
    )
    published = []
    const issues: IssueDeps = {
      workspaces,
      issues: createIssueRepository(db),
      comments: createCommentRepository(db),
      events: { publish: (_topic, change) => published.push(`${change.scope}:${change.identifier}`) }
    }

    const projectDeps: ProjectDeps = {
      projects: createProjectRepository(db),
      updates: createProjectUpdateRepository(db),
      milestones: createProjectMilestoneRepository(db),
      workspaces,
      events: { publish: () => published.push('workspace') }
    }

    const server = createKnbunMcpServer({ userId: agent.id, issues, projects: projectDeps })
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    client = new Client({ name: 'test', version: '0' })
    await client.connect(clientSide)
  })

  it('offers the issue tools', async () => {
    const { tools } = await client.listTools()

    expect(tools.map(t => t.name).sort()).toEqual(['add_comment', 'create_issue', 'delete_issue', 'get_issue', 'get_project', 'get_workspace', 'list_issues', 'next_task', 'post_project_update', 'restore_issue', 'update_issue'])
  })

  it('posts a project update and reads the project health back', async () => {
    expect((await call('get_project', { project: 'launch' })).json()).toMatchObject({ name: 'Launch', health: null, updates: [] })

    const posted = await call('post_project_update', { project: 'Launch', health: 'at risk', body: 'Blocked on the vendor' })
    expect(posted.isError).toBe(false)
    expect(published).toContain('workspace')

    const project = (await call('get_project', { project: 'Launch' })).json()
    expect(project).toMatchObject({
      name: 'Launch',
      status: 'In Progress',
      lead: 'Ana',
      health: 'At risk',
      updates: [{ by: 'Claude', health: 'At risk', body: 'Blocked on the vendor' }]
    })
  })

  it('names the project\'s members', async () => {
    expect((await call('get_project', { project: 'Launch' })).json().members).toEqual([])
    await db.insert(projectMembers).values({ projectId: 'p-launch', userId: 'ana' })
    expect((await call('get_project', { project: 'Launch' })).json().members).toEqual(['Ana'])
  })

  it('explains an unknown project or health', async () => {
    expect((await call('get_project', { project: 'Nope' })).text).toMatch(/Unknown project "Nope". Projects: Beta, Launch|Unknown project "Nope". Projects: Launch, Beta/)
    const bad = await call('post_project_update', { project: 'Launch', health: 'meh', body: 'x' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/On track, At risk, Off track/)
  })

  it('explains an invalid update body as path: message', async () => {
    expect(await call('post_project_update', { project: 'Launch', health: 'on track', body: '   ' }))
      .toMatchObject({ isError: true, text: 'body: Write what changed' })
  })

  it('deletes an issue to the trash and restores it', async () => {
    await call('create_issue', { title: 'Oops', assignee: 'me' })

    const deleted = (await call('delete_issue', { identifier: 'ar-1' })).json()

    expect(deleted).toMatchObject({ identifier: 'AR-1', deleted: true })
    expect((await call('list_issues')).json().issues).toEqual([])
    expect((await call('next_task')).text).toContain('Nothing is assigned to you')
    expect((await call('get_issue', { identifier: 'AR-1' })).json()).toMatchObject({ deleted: true, deletedBy: 'Claude' })
    const refused = await call('update_issue', { identifier: 'AR-1', title: 'x' })
    expect(refused).toMatchObject({ isError: true, text: 'AR-1 is deleted. Restore it first.' })
    expect((await call('create_issue', { title: 'Next' })).json().identifier).toBe('AR-2')

    expect((await call('restore_issue', { identifier: 'AR-1' })).json()).toMatchObject({ identifier: 'AR-1', deleted: false })
    expect((await call('list_issues')).json().issues.map((i: { identifier: string }) => i.identifier).sort()).toEqual(['AR-1', 'AR-2'])
    expect(published).toContain('issue:AR-1')
  })

  it('describes the workspace in names an agent can use', async () => {
    const workspace = (await call('get_workspace')).json()

    expect(workspace).toMatchObject({
      workspace: 'Acme Rocket',
      you: 'Claude',
      teams: [{ key: 'AR', name: 'Acme Rocket', statuses: expect.arrayContaining([{ name: 'In Progress', type: 'started' }]), members: ['Ana', 'Claude'] }],
      priorities: ['No priority', 'Urgent', 'High', 'Medium', 'Low'],
      labels: ['Bug', 'UI'],
      projects: [
        { name: 'Beta', status: 'Planned', lead: null, targetDate: null },
        { name: 'Launch', status: 'In Progress', lead: 'Ana', targetDate: '2027-03-31' }
      ]
    })
  })

  it('sets and clears the project by name, and filters by project', async () => {
    const created = (await call('create_issue', { title: 'Landing page', project: 'launch', assignee: 'me', status: 'Todo' })).json()
    expect(created.project).toBe('Launch')
    await call('create_issue', { title: 'Other', assignee: 'me', status: 'Todo', priority: 'Urgent' })

    expect((await call('update_issue', { identifier: 'AR-1', project: 'Beta' })).json().project).toBe('Beta')
    expect((await call('update_issue', { identifier: 'AR-1', project: null })).json().project).toBeNull()
    await call('update_issue', { identifier: 'AR-1', project: 'Launch' })

    const titles = async (args: Record<string, unknown>) => (await call('list_issues', args)).json().issues.map((i: { title: string }) => i.title)
    expect(await titles({ project: 'LAUNCH' })).toEqual(['Landing page'])
    expect((await call('next_task', { project: 'Launch' })).json().title).toBe('Landing page')
    expect((await call('next_task', { project: 'Beta' })).text).toContain('Nothing assigned to you is in the project Beta')
    const timeline = (await call('get_issue', { identifier: 'AR-1' })).json().timeline.map((e: { text: string }) => e.text)
    expect(timeline).toEqual(expect.arrayContaining(['moved it to the project Launch', 'removed it from the project Beta']))

    const bad = await call('create_issue', { title: 'X', project: 'Gamma' })
    expect(bad).toMatchObject({ isError: true, text: 'Unknown project "Gamma". Projects: Beta, Launch' })
  })

  it('sets a milestone by name within the issue\'s project, and shows milestones on the project', async () => {
    await db.insert(projectMilestones).values([
      { id: 'm-alpha', projectId: 'p-launch', name: 'Alpha', targetDate: '2027-01-31' },
      { id: 'm-ga', projectId: 'p-launch', name: 'GA' },
      { id: 'm-b1', projectId: 'p-beta', name: 'B1' }
    ])
    await call('create_issue', { title: 'Landing page', project: 'Launch', status: 'Done' })
    await call('create_issue', { title: 'Docs', project: 'Launch' })

    expect((await call('update_issue', { identifier: 'AR-1', milestone: 'alpha' })).json()).toMatchObject({ project: 'Launch', milestone: 'Alpha' })
    expect((await call('update_issue', { identifier: 'AR-1', milestone: 'B1' })).text).toBe('Unknown milestone "B1" in Launch. Milestones: Alpha, GA')
    // Moving it to another project takes that project's milestone, or clears it.
    expect((await call('update_issue', { identifier: 'AR-2', project: 'Beta', milestone: 'B1' })).json()).toMatchObject({ project: 'Beta', milestone: 'B1' })
    expect((await call('update_issue', { identifier: 'AR-2', project: 'Launch' })).json()).toMatchObject({ project: 'Launch', milestone: null })
    expect((await call('update_issue', { identifier: 'AR-1', milestone: null })).json().milestone).toBeNull()
    await call('update_issue', { identifier: 'AR-1', milestone: 'Alpha' })

    const timeline = (await call('get_issue', { identifier: 'AR-1' })).json().timeline.map((e: { text: string }) => e.text)
    expect(timeline).toEqual(expect.arrayContaining(['moved it to the milestone Alpha', 'removed it from the milestone Alpha']))
    expect((await call('get_project', { project: 'Launch' })).json().milestones).toEqual([
      { name: 'Alpha', targetDate: '2027-01-31', progress: '1 of 1 issues completed' },
      { name: 'GA', targetDate: null, progress: '0 of 0 issues completed' }
    ])
    const noProject = await call('create_issue', { title: 'Loose' })
    expect((await call('update_issue', { identifier: noProject.json().identifier, milestone: 'GA' })).text).toBe('Put the issue in a project before choosing a milestone')
  })

  it('sets, adds and removes labels by name, and filters by label', async () => {
    const created = (await call('create_issue', { title: 'Broken button', labels: ['ui', 'Bug'], assignee: 'me', status: 'Todo' })).json()
    expect(created.labels).toEqual(['Bug', 'UI'])
    await call('create_issue', { title: 'Unlabeled', assignee: 'me', status: 'Todo', priority: 'Urgent' })

    expect((await call('update_issue', { identifier: 'AR-1', remove_labels: ['bug'] })).json().labels).toEqual(['UI'])
    expect((await call('update_issue', { identifier: 'AR-1', add_labels: ['Bug', 'UI'] })).json().labels).toEqual(['Bug', 'UI'])
    expect((await call('update_issue', { identifier: 'AR-1', labels: [] })).json().labels).toEqual([])
    await call('update_issue', { identifier: 'AR-1', labels: ['Bug'] })

    const titles = async (args: Record<string, unknown>) => (await call('list_issues', args)).json().issues.map((i: { title: string }) => i.title)
    expect(await titles({ label: 'bug' })).toEqual(['Broken button'])
    // The urgent one would come first, but only the labeled one matches.
    expect((await call('next_task', { label: 'Bug' })).json().title).toBe('Broken button')
    expect((await call('next_task', { label: 'UI' })).text).toContain('Nothing assigned to you has the label UI')
    expect((await call('get_issue', { identifier: 'AR-1' })).json().timeline).toContainEqual(expect.objectContaining({ text: 'added the label Bug' }))

    await db.delete(labels).where(eq(labels.id, 'l-bug'))
    expect((await call('get_issue', { identifier: 'AR-1' })).json().timeline).toContainEqual(expect.objectContaining({ text: 'added a deleted label' }))
  })

  it('answers an unknown label with the labels there are', async () => {
    const bad = await call('create_issue', { title: 'X', labels: ['Feature'] })

    expect(bad).toMatchObject({ isError: true, text: 'Unknown label "Feature". Labels: Bug, UI' })
  })

  it('creates, updates, comments and reads back an issue, all as the agent', async () => {
    const created = (await call('create_issue', { title: 'Write docs', status: 'Todo', priority: 'High', assignee: 'me' })).json()
    expect(created).toEqual({ identifier: 'AR-1', title: 'Write docs', status: 'Todo', priority: 'High', assignee: 'Claude', parent: null, labels: [], project: null, milestone: null })

    await call('update_issue', { identifier: 'ar-1', status: 'started' })
    await call('add_comment', { identifier: 'AR-1', body: 'Working on it.' })
    const issue = (await call('get_issue', { identifier: 'AR-1' })).json()

    expect(issue).toMatchObject({ identifier: 'AR-1', status: 'In Progress', description: '', subIssues: [] })
    expect(issue.timeline).toEqual([
      expect.objectContaining({ by: 'Claude', text: 'created the issue' }),
      expect.objectContaining({ by: 'Claude', text: 'changed status from Todo to In Progress' }),
      expect.objectContaining({ by: 'Claude', text: 'commented: Working on it.' })
    ])
    expect(published).toEqual(['issue:AR-1', 'issue:AR-1', 'timeline:AR-1'])
  })

  it('creates sub-issues and lists them under the parent', async () => {
    await call('create_issue', { title: 'Epic' })
    const child = (await call('create_issue', { title: 'Part', parent: 'AR-1' })).json()

    expect(child.parent).toBe('AR-1')
    expect((await call('get_issue', { identifier: 'AR-1' })).json().subIssues).toEqual([expect.objectContaining({ identifier: 'AR-2' })])
  })

  it('lists open issues by default and filters by assignee and status', async () => {
    await call('create_issue', { title: 'Mine', assignee: 'me' })
    await call('create_issue', { title: 'Ana', assignee: 'Ana' })
    await call('create_issue', { title: 'Shipped', assignee: 'me', status: 'Done' })

    const titles = async (args: Record<string, unknown>) => (await call('list_issues', args)).json().issues.map((i: { title: string }) => i.title)

    // Sorted: creation times have second precision, so the order within a priority depends on the clock.
    expect((await titles({})).sort()).toEqual(['Ana', 'Mine'])
    expect(await titles({ assignee: 'me' })).toEqual(['Mine'])
    expect(await titles({ status: ['Done'] })).toEqual(['Shipped'])
    expect((await titles({ include_closed: true, assignee: 'me' })).sort()).toEqual(['Mine', 'Shipped'])
  })

  it('next_task resumes started work first, then the most urgent assigned issue', async () => {
    expect((await call('next_task')).text).toMatch(/Nothing is assigned to you/)

    await call('create_issue', { title: 'Low', assignee: 'me', status: 'Todo', priority: 'Low' })
    await call('create_issue', { title: 'Urgent', assignee: 'me', status: 'Todo', priority: 'Urgent' })
    expect((await call('next_task')).json().title).toBe('Urgent')

    await call('create_issue', { title: 'Started', assignee: 'me', status: 'In Progress', priority: 'Low' })
    expect((await call('next_task')).json().title).toBe('Started')
  })

  it('answers mistakes with the valid options instead of failing', async () => {
    const badStatus = await call('create_issue', { title: 'X', status: 'Shipped' })
    expect(badStatus).toMatchObject({ isError: true, text: expect.stringContaining('Backlog, Todo, In Progress') })

    const missing = await call('get_issue', { identifier: 'AR-99' })
    expect(missing).toMatchObject({ isError: true, text: 'Issue not found' })

    // Access is checked before the input, as before: a missing issue says so.
    const empty = await call('update_issue', { identifier: 'AR-99' })
    expect(empty).toMatchObject({ isError: true, text: 'Issue not found' })
  })

  it('answers invalid input with each problem as path: message', async () => {
    const blank = await call('create_issue', { title: '   ' })
    expect(blank).toMatchObject({ isError: true, text: 'title: Enter a title' })
    // Every problem, as zod listed them.
    const two = await call('create_issue', { title: ' ', description: 'x'.repeat(10_001) })
    expect(two.text).toMatch(/^title: Enter a title; description: /)
    await call('create_issue', { title: 'Real' })
    const nothing = await call('update_issue', { identifier: 'AR-1' })
    expect(nothing).toMatchObject({ isError: true, text: 'input: Nothing to update' })
  })
})
