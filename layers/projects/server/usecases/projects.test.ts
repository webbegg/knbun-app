import { beforeEach, describe, expect, it } from 'vitest'
import { Deferred, Effect } from 'effect'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { teamMembers, teams, workflowStates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace, getWorkspaceShell } from '#layers/workspace/server/usecases/testing'
import { issues } from '#layers/issues/server/db/schema'
import { createProjectRepository } from '../infrastructure/project-repository'
import { createProjectUpdateRepository } from '../infrastructure/project-update-repository'
import { createProjectMilestoneRepository } from '../infrastructure/project-milestone-repository'
import { createProject, deleteProject, getProject, listProjects, updateProject } from './testing'
import type { ProjectDeps } from './testing'

describe('projects', () => {
  let db: Db
  let deps: ProjectDeps
  let workspaceId: string
  let published: Array<{ workspaceId: string, issues: boolean }>

  beforeEach(async () => {
    db = await createTestDb()
    published = []
    deps = {
      projects: createProjectRepository(db),
      updates: createProjectUpdateRepository(db),
      milestones: createProjectMilestoneRepository(db),
      workspaces: createWorkspaceRepository(db),
      events: { publish: (workspaceId, change) => published.push({ workspaceId, ...change }) }
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    workspaceId = workspace.id
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values({ workspaceId, userId: 'mia', role: 'member' })
  })

  it('lets any member create projects, listed by name', async () => {
    await createProject(deps, 'mia', 'acme', { name: 'Website' })
    const launch = await createProject(deps, 'ana', 'acme', { name: '  Launch ', status: 'started', leadId: 'mia', targetDate: '2027-03-31', description: 'Ship it' })

    expect(launch).toMatchObject({
      name: 'Launch', status: 'started', leadId: 'mia', targetDate: '2027-03-31', description: 'Ship it', progress: { completed: 0, total: 0 }
    })
    expect((await listProjects(deps, 'mia', 'acme')).map(p => [p.name, p.status])).toEqual([['Launch', 'started'], ['Website', 'planned']])
  })

  it('puts the projects in the workspace shell', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch' })

    const shell = await getWorkspaceShell({ workspaces: createWorkspaceRepository(db) }, 'mia', 'acme')
    expect(shell.projects).toEqual([{ id: launch.id, name: 'Launch', status: 'planned', leadId: null, targetDate: null, repoUrl: null }])
  })

  it('refuses a name already used in the workspace, whatever its case', async () => {
    await createProject(deps, 'ana', 'acme', { name: 'Launch' })
    const site = await createProject(deps, 'ana', 'acme', { name: 'Website' })

    await expect(createProject(deps, 'ana', 'acme', { name: 'launch' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateProject(deps, 'ana', 'acme', site.id, { name: 'LAUNCH' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(createProject(deps, 'eve', 'evil', { name: 'Launch' })).resolves.toMatchObject({ name: 'Launch' })
  })

  it('refuses a name that differs only by non-ASCII case or Unicode spelling', async () => {
    await createProject(deps, 'ana', 'acme', { name: 'Ärger' })
    const site = await createProject(deps, 'ana', 'acme', { name: 'Site' })

    await expect(createProject(deps, 'ana', 'acme', { name: 'ärger' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateProject(deps, 'ana', 'acme', site.id, { name: 'ÄRGER' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateProject(deps, 'ana', 'acme', site.id, { name: 'SITE' })).resolves.toMatchObject({ name: 'SITE' })
    await expect(createProject(deps, 'ana', 'acme', { name: 'site' })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('caps how many projects a workspace can have', async () => {
    const capped = { ...deps, maxProjects: 1 }
    await createProject(capped, 'mia', 'acme', { name: 'One' })

    await expect(createProject(capped, 'mia', 'acme', { name: 'Two' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('1 projects') })
  })

  it('keeps the cap when creates race', async () => {
    const capped = { ...deps, maxProjects: 2 }
    await createProject(capped, 'mia', 'acme', { name: 'One' })

    const results = await Promise.allSettled(['A', 'B', 'C'].map(name => createProject(capped, 'mia', 'acme', { name })))

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(r => r.status === 'rejected').map(r => (r as PromiseRejectedResult).reason.code)).toEqual(['invalid', 'invalid'])
  })

  it('takes only a workspace member as lead, and only real dates', async () => {
    await expect(createProject(deps, 'ana', 'acme', { name: 'X', leadId: 'eve' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(createProject(deps, 'ana', 'acme', { name: 'X', targetDate: '2027-02-30' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(createProject(deps, 'ana', 'acme', { name: 'X', status: 'nope' as never })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('lets any member edit a project, and clear its lead and date', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch', leadId: 'ana', targetDate: '2027-01-01' })

    expect(await updateProject(deps, 'mia', 'acme', launch.id, { name: 'Liftoff', status: 'paused', description: '# Plan' }))
      .toMatchObject({ name: 'Liftoff', status: 'paused', description: '# Plan', leadId: 'ana' })
    expect(await updateProject(deps, 'mia', 'acme', launch.id, { leadId: null, targetDate: null }))
      .toMatchObject({ leadId: null, targetDate: null })
    await expect(updateProject(deps, 'mia', 'acme', launch.id, { leadId: 'eve' })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('sets and clears the repo URL, refusing one that isn\'t a plain git URL', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch' })
    expect(launch.repoUrl).toBeNull()

    expect(await updateProject(deps, 'mia', 'acme', launch.id, { repoUrl: 'git@github.com:webbegg/knbun-app.git' }))
      .toMatchObject({ repoUrl: 'git@github.com:webbegg/knbun-app.git' })
    expect(await getProject(deps, 'ana', 'acme', launch.id)).toMatchObject({ repoUrl: 'git@github.com:webbegg/knbun-app.git' })
    await expect(updateProject(deps, 'mia', 'acme', launch.id, { repoUrl: 'https://user:token@github.com/a/b' })).rejects.toMatchObject({ code: 'invalid' })
    expect(await updateProject(deps, 'mia', 'acme', launch.id, { repoUrl: null })).toMatchObject({ repoUrl: null })
  })

  it('counts progress over the live, not canceled issues of the viewer\'s teams', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch' })
    const [team] = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId))
    const states = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team!.id))
    const state = (type: string) => states.find(s => s.type === type)!.id
    const issue = (n: number, type: string, extra: object = {}) =>
      ({ id: `i${n}`, teamId: team!.id, number: n, title: 'x', stateId: state(type), creatorId: 'ana', projectId: launch.id, ...extra })
    await db.insert(issues).values([
      issue(1, 'completed'), issue(2, 'completed'), issue(3, 'started'), issue(4, 'canceled'),
      issue(5, 'completed', { deletedAt: new Date() }), issue(6, 'backlog', { projectId: null })
    ])

    expect((await getProject(deps, 'ana', 'acme', launch.id)).progress).toEqual({ completed: 2, total: 3 })
    // Mia isn't in the team: she sees the project, not its issues.
    expect((await getProject(deps, 'mia', 'acme', launch.id)).progress).toEqual({ completed: 0, total: 0 })
    await db.insert(teamMembers).values({ teamId: team!.id, userId: 'mia' })
    expect((await listProjects(deps, 'mia', 'acme'))[0]!.progress).toEqual({ completed: 2, total: 3 })
  })

  it('tells the workspace\'s open apps about every change; deleting changes issues too', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch' })
    await updateProject(deps, 'mia', 'acme', launch.id, { status: 'started' })
    await expect(createProject(deps, 'ana', 'acme', { name: 'launch' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(deleteProject(deps, 'mia', 'acme', launch.id)).rejects.toMatchObject({ code: 'forbidden' })
    await deleteProject(deps, 'ana', 'acme', launch.id)

    // Failed attempts publish nothing.
    expect(published).toEqual([
      { workspaceId, issues: false },
      { workspaceId, issues: false },
      { workspaceId, issues: true }
    ])
  })

  it('lets only owners and admins delete a project; its issues stay, out of it', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch' })
    const [team] = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId))
    const [state] = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team!.id)).limit(1)
    await db.insert(issues).values({ id: 'i1', teamId: team!.id, number: 1, title: 'x', stateId: state!.id, creatorId: 'ana', projectId: launch.id })

    await expect(deleteProject(deps, 'mia', 'acme', launch.id)).rejects.toMatchObject({ code: 'forbidden' })
    await deleteProject(deps, 'ana', 'acme', launch.id)

    expect(await listProjects(deps, 'ana', 'acme')).toEqual([])
    expect((await db.select().from(issues))[0]).toMatchObject({ id: 'i1', projectId: null })
  })

  describe('creation hook (M4 S11)', () => {
    it('reports a created project, with its workspace, after the write', async () => {
      const reported: Array<{ workspaceId: string, id: string, name: string, description: string }> = []
      deps.hooks = { onCreated: project => Effect.sync(() => void reported.push(project)) }

      const launch = await createProject(deps, 'mia', 'acme', { name: 'Launch', description: 'Ship it' })

      // The hook is forked as the write ends and starts at once (R3-001): nothing to wait for.
      expect(reported).toEqual([expect.objectContaining({ workspaceId, id: launch.id, name: 'Launch', description: 'Ship it' })])
      // A refused creation reports nothing.
      await expect(createProject(deps, 'mia', 'acme', { name: 'launch' })).rejects.toMatchObject({ code: 'conflict' })
      expect(reported).toHaveLength(1)
    })

    it('never lets the hook fail or block the write', async () => {
      deps.hooks = { onCreated: () => Effect.fail('boom' as never) }
      await expect(createProject(deps, 'mia', 'acme', { name: 'A' })).resolves.toMatchObject({ name: 'A' })
      deps.hooks = { onCreated: () => Effect.die(new Error('defect')) }
      await expect(createProject(deps, 'mia', 'acme', { name: 'B' })).resolves.toMatchObject({ name: 'B' })
      expect((await listProjects(deps, 'mia', 'acme')).map(p => p.name)).toEqual(['A', 'B'])
    })

    it('answers while a hook never completes (the hook is forked, whatever the provider)', async () => {
      const gate = Deferred.makeUnsafe<null>()
      let began = false
      deps.hooks = { onCreated: () => Effect.sync(() => void (began = true)).pipe(Effect.andThen(Deferred.await(gate))) }

      await expect(createProject(deps, 'mia', 'acme', { name: 'Slow hook' })).resolves.toMatchObject({ name: 'Slow hook' })

      // The hook began and is still waiting; letting it go ends its fiber.
      expect(began).toBe(true)
      Deferred.doneUnsafe(gate, Effect.succeed(null))
    }, 2000)

    it('does nothing by default', async () => {
      await expect(createProject(deps, 'mia', 'acme', { name: 'Plain' })).resolves.toMatchObject({ name: 'Plain' })
    })
  })

  it('hides workspaces and their projects from outsiders', async () => {
    const launch = await createProject(deps, 'ana', 'acme', { name: 'Launch' })

    await expect(listProjects(deps, 'eve', 'acme')).rejects.toMatchObject({ code: 'not_found' })
    await expect(createProject(deps, 'eve', 'acme', { name: 'X' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(getProject(deps, 'eve', 'evil', launch.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(updateProject(deps, 'eve', 'evil', launch.id, { name: 'Mine' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteProject(deps, 'eve', 'evil', launch.id)).rejects.toMatchObject({ code: 'not_found' })
  })
})
