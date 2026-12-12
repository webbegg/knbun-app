import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { projectMilestones, projects } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/workspace'
import { createCommentRepository } from '../infrastructure/comment-repository'
import { createIssueRepository } from '../infrastructure/issue-repository'
import { createIssue, getIssue, getIssueTimeline, updateIssue } from './issues'
import type { IssueDeps } from './issues'

describe('issue milestones', () => {
  let db: Db
  let deps: IssueDeps

  const activity = async () => (await getIssueTimeline(deps, 'ana', 'acme-rocket', 'AR-1'))
    .flatMap(e => e.kind === 'activity' ? [[e.field, e.from, e.to]] : [])

  beforeEach(async () => {
    db = await createTestDb()
    deps = {
      workspaces: createWorkspaceRepository(db),
      issues: createIssueRepository(db),
      comments: createCommentRepository(db),
      events: { publish: () => {} }
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace(deps, 'ana', { name: 'Acme Rocket' }) // team AR
    await db.insert(projects).values([
      { id: 'launch', workspaceId: workspace.id, name: 'Launch', status: 'started' },
      { id: 'beta', workspaceId: workspace.id, name: 'Beta', status: 'planned' }
    ])
    await db.insert(projectMilestones).values([
      { id: 'alpha', projectId: 'launch', name: 'Alpha' },
      { id: 'ga', projectId: 'launch', name: 'GA' },
      { id: 'beta-m1', projectId: 'beta', name: 'M1' }
    ])
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', projectId: 'launch' })
  })

  it('puts an issue in a milestone of its project and moves it between them, recording each', async () => {
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).milestoneId).toBeNull()

    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'alpha' })
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'ga' })
    expect((await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: null })).milestoneId).toBeNull()

    expect(await activity()).toEqual([['milestone', null, 'alpha'], ['milestone', 'alpha', 'ga'], ['milestone', 'ga', null]])
  })

  it('refuses a milestone of another project, or with no project', async () => {
    await expect(updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'beta-m1' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'nope' })).rejects.toMatchObject({ code: 'invalid' })
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: null })
    await expect(updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'alpha' })).rejects.toMatchObject({ code: 'invalid' })
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).milestoneId).toBeNull()
  })

  it('takes a milestone of the project it moves to in the same change', async () => {
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'alpha' })
    const moved = await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: 'beta', milestoneId: 'beta-m1' })
    expect(moved).toMatchObject({ projectId: 'beta', milestoneId: 'beta-m1' })
  })

  it('clears the milestone when the issue leaves its project', async () => {
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'alpha' })

    expect((await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: 'beta' })).milestoneId).toBeNull()
    expect((await activity()).slice(1)).toEqual([['project', 'launch', 'beta'], ['milestone', 'alpha', null]])

    // Setting the same project again keeps it.
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'beta-m1' })
    expect((await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: 'beta' })).milestoneId).toBe('beta-m1')
  })

  it('never stores a milestone of another project even if the use-case check is bypassed', async () => {
    const issue = await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')

    await deps.issues.update(issue.id, { milestoneId: 'beta-m1' }, { actorId: 'ana', changes: [{ field: 'milestone', from: null, to: 'beta-m1' }] })
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).milestoneId).toBeNull()
    // Nothing was stored, so nothing is recorded.
    expect(await activity()).toEqual([])

    // Checked against the project it moves to in the same write, too.
    await deps.issues.update(issue.id, { projectId: 'beta', milestoneId: 'alpha' }, { actorId: 'ana', changes: [] })
    expect(await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).toMatchObject({ projectId: 'beta', milestoneId: null })
  })

  it('leaves the issue in the project when its milestone is deleted, and out of both with the project', async () => {
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'alpha' })
    await db.delete(projectMilestones).where(eq(projectMilestones.id, 'alpha'))
    expect(await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).toMatchObject({ projectId: 'launch', milestoneId: null })

    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { milestoneId: 'ga' })
    await db.delete(projects).where(eq(projects.id, 'launch'))
    expect(await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).toMatchObject({ projectId: null, milestoneId: null })
  })

  it('lists milestones in the workspace shell, by target date with undated ones last', async () => {
    await db.update(projectMilestones).set({ targetDate: '2027-06-01' }).where(eq(projectMilestones.id, 'ga'))
    await db.insert(projectMilestones).values({ id: 'beta-m0', projectId: 'beta', name: 'M0', targetDate: '2027-01-01' })
    const shell = await deps.workspaces.listMilestones((await deps.workspaces.findMembership('acme-rocket', 'ana'))!.workspace.id)
    const byProject = (projectId: string) => shell.filter(m => m.projectId === projectId).map(m => m.name)
    expect(byProject('launch')).toEqual(['GA', 'Alpha'])
    expect(byProject('beta')).toEqual(['M0', 'M1'])
    expect(shell[0]).toEqual({ id: expect.any(String), projectId: expect.any(String), name: expect.any(String), targetDate: expect.anything() })
  })
})
