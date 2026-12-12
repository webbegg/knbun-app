import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { projectMembers, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/workspace'
import { createProjectMilestoneRepository } from '../infrastructure/project-milestone-repository'
import { createProjectRepository } from '../infrastructure/project-repository'
import { createProjectUpdateRepository } from '../infrastructure/project-update-repository'
import { addProjectMember, createProject, getProject, listProjects, removeProjectMember } from './projects'
import type { ProjectDeps } from './projects'

describe('project members', () => {
  let db: Db
  let deps: ProjectDeps
  let published: Array<{ workspaceId: string, issues: boolean }>
  let projectId: string

  const members = async (id = projectId) => (await getProject(deps, 'ana', 'acme', id)).memberIds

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
      { id: 'max', email: 'max@example.com', name: 'Max', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values([
      { workspaceId: workspace.id, userId: 'mia', role: 'member' },
      { workspaceId: workspace.id, userId: 'max', role: 'member' }
    ])
    projectId = (await createProject(deps, 'ana', 'acme', { name: 'Launch' })).id
    published.length = 0
  })

  it('starts with no members', async () => {
    expect(await members()).toEqual([])
    expect((await listProjects(deps, 'ana', 'acme'))[0]!.memberIds).toEqual([])
  })

  it('lets any member add and remove workspace members, in the order they were added', async () => {
    await addProjectMember(deps, 'mia', 'acme', projectId, 'max')
    await addProjectMember(deps, 'mia', 'acme', projectId, 'ana')
    expect(await members()).toEqual(['max', 'ana'])
    expect((await listProjects(deps, 'mia', 'acme'))[0]!.memberIds).toEqual(['max', 'ana'])

    await removeProjectMember(deps, 'mia', 'acme', projectId, 'max')
    expect(await members()).toEqual(['ana'])
    expect(published.map(p => p.issues)).toEqual([false, false, false])
  })

  it('adds and removes idempotently', async () => {
    await addProjectMember(deps, 'ana', 'acme', projectId, 'mia')
    await addProjectMember(deps, 'ana', 'acme', projectId, 'mia')
    expect(await members()).toEqual(['mia'])
    await removeProjectMember(deps, 'ana', 'acme', projectId, 'mia')
    await removeProjectMember(deps, 'ana', 'acme', projectId, 'mia')
    expect(await members()).toEqual([])
  })

  it('only takes members of the workspace', async () => {
    await expect(addProjectMember(deps, 'ana', 'acme', projectId, 'eve')).rejects.toMatchObject({ code: 'invalid' })
    await expect(addProjectMember(deps, 'ana', 'acme', projectId, 'nobody')).rejects.toMatchObject({ code: 'invalid' })
    expect(await members()).toEqual([])
  })

  it('refuses someone no longer in the workspace even if a stale row names them', async () => {
    await db.insert(projectMembers).values({ projectId, userId: 'eve' })
    await expect(addProjectMember(deps, 'ana', 'acme', projectId, 'eve')).rejects.toMatchObject({ code: 'invalid' })
    expect(published).toEqual([])
  })

  it('hides projects from outsiders and keeps members per project', async () => {
    await expect(addProjectMember(deps, 'eve', 'acme', projectId, 'eve')).rejects.toMatchObject({ code: 'not_found' })
    await expect(addProjectMember(deps, 'eve', 'evil', projectId, 'eve')).rejects.toMatchObject({ code: 'not_found' })
    await expect(removeProjectMember(deps, 'eve', 'acme', projectId, 'ana')).rejects.toMatchObject({ code: 'not_found' })
    const other = (await createProject(deps, 'ana', 'acme', { name: 'Other' })).id
    await addProjectMember(deps, 'ana', 'acme', other, 'mia')
    expect(await members()).toEqual([])
    expect(await members(other)).toEqual(['mia'])
    expect(published.filter(p => p.issues === false)).toHaveLength(2)
  })
})
