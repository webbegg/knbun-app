import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { projectUpdates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/facades'
import { createProjectRepository } from '../infrastructure/project-repository'
import { createProjectUpdateRepository } from '../infrastructure/project-update-repository'
import { createProjectMilestoneRepository } from '../infrastructure/project-milestone-repository'
import { createProject, deleteProject, deleteProjectUpdate, editProjectUpdate, getProject, listProjects, listProjectUpdates, postProjectUpdate } from './facades'
import type { ProjectDeps } from './facades'

describe('project updates', () => {
  let db: Db
  let deps: ProjectDeps
  let published: Array<{ workspaceId: string, issues: boolean }>
  let projectId: string
  let clock: number

  beforeEach(async () => {
    db = await createTestDb()
    published = []
    clock = 1_000_000
    deps = {
      projects: createProjectRepository(db),
      updates: createProjectUpdateRepository(db),
      milestones: createProjectMilestoneRepository(db),
      workspaces: createWorkspaceRepository(db),
      events: { publish: (workspaceId, change) => published.push({ workspaceId, ...change }) },
      now: () => clock++
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: 'mia', role: 'member' })
    projectId = (await createProject(deps, 'ana', 'acme', { name: 'Launch' })).id
    published.length = 0
  })

  it('lets any member post, newest first, and the latest sets the project health', async () => {
    expect((await getProject(deps, 'ana', 'acme', projectId)).health).toBeNull()

    await postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: '  Kickoff done  ' })
    const second = await postProjectUpdate(deps, 'mia', 'acme', projectId, { health: 'at_risk', body: 'Vendor is late' })

    expect(second).toEqual({ id: expect.any(String), projectId, authorId: 'mia', health: 'at_risk', body: 'Vendor is late', createdAt: expect.any(Number), editedAt: null })
    expect((await listProjectUpdates(deps, 'ana', 'acme', projectId)).map(u => [u.authorId, u.body])).toEqual([['mia', 'Vendor is late'], ['ana', 'Kickoff done']])
    const project = await getProject(deps, 'ana', 'acme', projectId)
    expect(project).toMatchObject({ health: 'at_risk', lastUpdateAt: second.createdAt })
    expect((await listProjects(deps, 'mia', 'acme'))[0]).toMatchObject({ health: 'at_risk' })
    expect(published).toHaveLength(2)
  })

  it('hides projects and their updates from outsiders', async () => {
    await expect(listProjectUpdates(deps, 'eve', 'acme', projectId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(postProjectUpdate(deps, 'eve', 'acme', projectId, { health: 'on_track', body: 'Hi' })).rejects.toMatchObject({ code: 'not_found' })
    // Their own workspace doesn't reach this project either.
    await expect(postProjectUpdate(deps, 'eve', 'evil', projectId, { health: 'on_track', body: 'Hi' })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.select().from(projectUpdates)).toEqual([])
  })

  it('rejects an empty or overlong update, or an unknown health', async () => {
    await expect(postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: '   ' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: 'x'.repeat(10_001) })).rejects.toMatchObject({ code: 'invalid' })
    await expect(postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'fine' as never, body: 'Hi' })).rejects.toMatchObject({ code: 'invalid' })
    expect(await db.select().from(projectUpdates)).toEqual([])
  })

  it('lets only the author edit or delete an update', async () => {
    const update = await postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: 'Fine' })

    await expect(editProjectUpdate(deps, 'mia', 'acme', projectId, update.id, { body: 'Mine now' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(deleteProjectUpdate(deps, 'mia', 'acme', projectId, update.id)).rejects.toMatchObject({ code: 'forbidden' })

    const edited = await editProjectUpdate(deps, 'ana', 'acme', projectId, update.id, { health: 'off_track' })
    expect(edited).toMatchObject({ body: 'Fine', health: 'off_track', editedAt: expect.any(Number) })
    expect((await getProject(deps, 'ana', 'acme', projectId)).health).toBe('off_track')
    await expect(editProjectUpdate(deps, 'ana', 'acme', projectId, 'nope', { body: 'x' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('falls back to the previous health when the latest update is deleted', async () => {
    await postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: 'Fine' })
    const latest = await postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'off_track', body: 'Bad' })

    await deleteProjectUpdate(deps, 'ana', 'acme', projectId, latest.id)

    expect((await getProject(deps, 'ana', 'acme', projectId)).health).toBe('on_track')
    expect(await listProjectUpdates(deps, 'ana', 'acme', projectId)).toHaveLength(1)
    await expect(deleteProjectUpdate(deps, 'ana', 'acme', projectId, latest.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('keeps a project to a bounded number of updates', async () => {
    deps.maxUpdates = 1
    await postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: 'One' })

    await expect(postProjectUpdate(deps, 'ana', 'acme', projectId, { health: 'on_track', body: 'Two' })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('removes the updates with their project', async () => {
    await postProjectUpdate(deps, 'mia', 'acme', projectId, { health: 'on_track', body: 'Fine' })

    await deleteProject(deps, 'ana', 'acme', projectId)

    expect(await db.select().from(projectUpdates)).toEqual([])
  })
})
