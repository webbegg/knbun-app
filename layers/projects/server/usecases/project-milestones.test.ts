import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace, getWorkspaceShell } from '#layers/workspace/server/usecases/facades'
import { createProjectMilestoneRepository } from '../infrastructure/project-milestone-repository'
import { createProjectRepository } from '../infrastructure/project-repository'
import { createProjectUpdateRepository } from '../infrastructure/project-update-repository'
import { createMilestone, createProject, deleteMilestone, deleteProject, updateMilestone } from './facades'
import type { ProjectDeps } from './facades'

describe('project milestones', () => {
  let db: Db
  let deps: ProjectDeps
  let published: Array<{ workspaceId: string, issues: boolean }>
  let projectId: string

  const milestones = async (actor = 'ana') =>
    (await getWorkspaceShell({ workspaces: createWorkspaceRepository(db) }, actor, 'acme')).milestones.map(m => [m.name, m.targetDate])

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
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: 'mia', role: 'member' })
    projectId = (await createProject(deps, 'ana', 'acme', { name: 'Launch' })).id
    published.length = 0
  })

  it('lets any member add, rename, date and delete milestones, ordered by target date', async () => {
    const alpha = await createMilestone(deps, 'mia', 'acme', projectId, { name: '  Alpha  ' })
    await createMilestone(deps, 'ana', 'acme', projectId, { name: 'Beta', targetDate: '2027-03-01' })
    expect(alpha).toEqual({ id: expect.any(String), projectId, name: 'Alpha', targetDate: null })
    expect(await milestones()).toEqual([['Beta', '2027-03-01'], ['Alpha', null]])

    expect(await updateMilestone(deps, 'mia', 'acme', projectId, alpha.id, { name: 'Alpha 1', targetDate: '2027-01-15' }))
      .toEqual({ id: alpha.id, projectId, name: 'Alpha 1', targetDate: '2027-01-15' })
    expect(await milestones()).toEqual([['Alpha 1', '2027-01-15'], ['Beta', '2027-03-01']])

    await deleteMilestone(deps, 'mia', 'acme', projectId, alpha.id)
    expect(await milestones()).toEqual([['Beta', '2027-03-01']])
    expect(published.map(p => p.issues)).toEqual([false, false, false, true])
  })

  it('keeps names unique within a project in any case', async () => {
    const alpha = await createMilestone(deps, 'ana', 'acme', projectId, { name: 'Alpha' })
    const beta = await createMilestone(deps, 'ana', 'acme', projectId, { name: 'Beta' })
    await expect(createMilestone(deps, 'ana', 'acme', projectId, { name: 'alpha' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateMilestone(deps, 'ana', 'acme', projectId, beta.id, { name: 'ALPHA' })).rejects.toMatchObject({ code: 'conflict' })
    // Another project may reuse it.
    const other = (await createProject(deps, 'ana', 'acme', { name: 'Other' })).id
    await expect(createMilestone(deps, 'ana', 'acme', other, { name: 'Alpha' })).resolves.toMatchObject({ name: 'Alpha' })
    expect(alpha.name).toBe('Alpha')
  })

  it('validates names and dates and caps milestones per project', async () => {
    await expect(createMilestone(deps, 'ana', 'acme', projectId, { name: '  ' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('Enter a milestone name') })
    await expect(createMilestone(deps, 'ana', 'acme', projectId, { name: 'X', targetDate: '2027-02-30' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('That date does not exist') })
    const capped = { ...deps, maxMilestones: 2 }
    await createMilestone(capped, 'ana', 'acme', projectId, { name: 'One' })
    await createMilestone(capped, 'ana', 'acme', projectId, { name: 'Two' })
    await expect(createMilestone(capped, 'ana', 'acme', projectId, { name: 'Three' })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('hides milestones from outsiders and keeps them to their project', async () => {
    const alpha = await createMilestone(deps, 'ana', 'acme', projectId, { name: 'Alpha' })
    const other = (await createProject(deps, 'ana', 'acme', { name: 'Other' })).id
    await expect(createMilestone(deps, 'eve', 'acme', projectId, { name: 'Mine' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(createMilestone(deps, 'eve', 'evil', projectId, { name: 'Mine' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(updateMilestone(deps, 'eve', 'acme', projectId, alpha.id, { name: 'Mine' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteMilestone(deps, 'eve', 'evil', projectId, alpha.id)).rejects.toMatchObject({ code: 'not_found' })
    // Through another project's path, it isn't found either.
    await expect(updateMilestone(deps, 'ana', 'acme', other, alpha.id, { name: 'Moved' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteMilestone(deps, 'ana', 'acme', other, alpha.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(await milestones()).toEqual([['Alpha', null]])
    await expect(getWorkspaceShell({ workspaces: createWorkspaceRepository(db) }, 'eve', 'evil')).resolves.toMatchObject({ milestones: [] })
  })

  it('goes with its project', async () => {
    await createMilestone(deps, 'ana', 'acme', projectId, { name: 'Alpha' })
    await deleteProject(deps, 'ana', 'acme', projectId)
    expect(await milestones()).toEqual([])
  })
})
