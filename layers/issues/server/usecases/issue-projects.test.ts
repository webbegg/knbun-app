import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { projects, teamMembers, teams, workflowStates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createCommentRepository } from '../infrastructure/comment-repository'
import { createIssueRepository } from '../infrastructure/issue-repository'
import { createIssue, deleteIssue, getIssue, getIssueTimeline, listProjectIssues, listTeamIssues, updateIssue } from './testing'
import type { IssueDeps } from './testing'

describe('issue projects', () => {
  let db: Db
  let deps: IssueDeps
  let workspaceId: string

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
      { id: 'bo', email: 'bo@example.com', name: 'Bo', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace(deps, 'ana', { name: 'Acme Rocket' }) // team AR
    workspaceId = workspace.id
    const { workspace: evil } = await createWorkspace(deps, 'eve', { name: 'Evil' })
    await db.insert(projects).values([
      { id: 'launch', workspaceId, name: 'Launch', status: 'started' },
      { id: 'beta', workspaceId, name: 'Beta', status: 'planned' },
      { id: 'theirs', workspaceId: evil.id, name: 'Theirs', status: 'planned' }
    ])
  })

  it('creates an issue in a project, or in none', async () => {
    expect((await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', projectId: 'launch' })).projectId).toBe('launch')
    expect((await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'Two' })).projectId).toBeNull()
    expect((await listTeamIssues(deps, 'ana', 'acme-rocket', 'AR')).map(i => i.projectId).sort()).toEqual(['launch', null].sort())
  })

  it('moves an issue between projects, recording each move', async () => {
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One' })

    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: 'launch' })
    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: 'beta' })
    expect((await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: null })).projectId).toBeNull()

    const activity = (await getIssueTimeline(deps, 'ana', 'acme-rocket', 'AR-1')).filter(e => e.kind === 'activity')
    expect(activity.map(e => e.kind === 'activity' && [e.field, e.from, e.to])).toEqual([
      ['project', null, 'launch'], ['project', 'launch', 'beta'], ['project', 'beta', null]
    ])
  })

  it('only takes projects of the issue\'s workspace', async () => {
    await expect(createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', projectId: 'theirs' })).rejects.toMatchObject({ code: 'invalid' })
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One' })
    await expect(updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { projectId: 'nope' })).rejects.toMatchObject({ code: 'invalid' })
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).projectId).toBeNull()
  })

  it('never stores another workspace\'s project even if the use-case check is bypassed', async () => {
    const issue = await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', projectId: 'launch' })

    await deps.issues.update(issue.id, { projectId: 'theirs' }, { actorId: 'ana', changes: [{ field: 'project', from: 'launch', to: 'theirs' }] })

    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).projectId).toBeNull()
    // The activity says what was stored, not what was asked for.
    const activity = (await getIssueTimeline(deps, 'ana', 'acme-rocket', 'AR-1')).filter(e => e.kind === 'activity')
    expect(activity.map(e => e.kind === 'activity' && [e.field, e.from, e.to])).toEqual([['project', 'launch', null]])
  })

  it('takes issues out of a project when it is deleted', async () => {
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', projectId: 'launch' })

    await db.delete(projects).where(eq(projects.id, 'launch'))

    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).projectId).toBeNull()
  })

  it('lists a project\'s live issues from the teams the user is in', async () => {
    const [ar] = await db.select().from(teams).where(eq(teams.key, 'AR'))
    // A second team that only Bo is in.
    await db.insert(teams).values({ id: 'des', workspaceId, name: 'Design', key: 'DES' })
    await db.insert(teamMembers).values([{ teamId: 'des', userId: 'bo' }, { teamId: ar!.id, userId: 'bo' }])
    await db.insert(workspaceMembers).values({ workspaceId, userId: 'bo', role: 'member' })
    await db.insert(workflowStates).values({ id: 'des-todo', teamId: 'des', name: 'Todo', type: 'unstarted', color: '#e2e2e2', position: 0 })

    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'In launch', projectId: 'launch' })
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'Elsewhere', projectId: 'beta' })
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'Trashed', projectId: 'launch' })
    await deleteIssue(deps, 'ana', 'acme-rocket', 'AR-3')
    await createIssue(deps, 'bo', 'acme-rocket', 'DES', { title: 'Design work', projectId: 'launch' })

    expect((await listProjectIssues(deps, 'ana', 'acme-rocket', 'launch')).map(i => i.identifier)).toEqual(['AR-1'])
    expect((await listProjectIssues(deps, 'bo', 'acme-rocket', 'launch')).map(i => i.identifier).sort()).toEqual(['AR-1', 'DES-1'])
    await expect(listProjectIssues(deps, 'ana', 'acme-rocket', 'theirs')).rejects.toMatchObject({ code: 'not_found' })
    await expect(listProjectIssues(deps, 'eve', 'acme-rocket', 'launch')).rejects.toMatchObject({ code: 'not_found' })
  })
})
