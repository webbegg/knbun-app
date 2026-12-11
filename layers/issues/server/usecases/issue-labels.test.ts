import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { labels } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/workspace'
import { createCommentRepository } from '../infrastructure/comment-repository'
import { createIssueRepository } from '../infrastructure/issue-repository'
import { createIssue, deleteIssue, getIssue, getIssueTimeline, listDeletedIssues, listTeamIssues, updateIssue } from './issues'
import type { IssueDeps } from './issues'

describe('issue labels', () => {
  let db: Db
  let deps: IssueDeps
  let published: number

  beforeEach(async () => {
    db = await createTestDb()
    published = 0
    deps = {
      workspaces: createWorkspaceRepository(db),
      issues: createIssueRepository(db),
      comments: createCommentRepository(db),
      events: { publish: () => published++ }
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace(deps, 'ana', { name: 'Acme Rocket' }) // team AR
    const { workspace: evil } = await createWorkspace(deps, 'eve', { name: 'Evil' })
    await db.insert(labels).values([
      { id: 'bug', workspaceId: workspace.id, name: 'Bug', color: '#eb5757' },
      { id: 'ui', workspaceId: workspace.id, name: 'UI', color: '#4ea7fc' },
      { id: 'api', workspaceId: workspace.id, name: 'API', color: '#bb87fc' },
      { id: 'theirs', workspaceId: evil.id, name: 'Theirs', color: '#000000' }
    ])
  })

  it('creates an issue with labels, returned in name order', async () => {
    const issue = await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', labelIds: ['ui', 'bug', 'api', 'bug'] })

    expect(issue.labelIds).toEqual(['api', 'bug', 'ui'])
    expect((await listTeamIssues(deps, 'ana', 'acme-rocket', 'AR'))[0]!.labelIds).toEqual(['api', 'bug', 'ui'])
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).labelIds).toEqual(['api', 'bug', 'ui'])
  })

  it('starts with no labels', async () => {
    expect((await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One' })).labelIds).toEqual([])
  })

  it('replaces the labels on update and records each one added or removed', async () => {
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', labelIds: ['bug', 'ui'] })

    const updated = await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { labelIds: ['ui', 'api'] })

    expect(updated.labelIds).toEqual(['api', 'ui'])
    const activity = (await getIssueTimeline(deps, 'ana', 'acme-rocket', 'AR-1')).filter(e => e.kind === 'activity')
    expect(activity.map(e => e.kind === 'activity' && [e.field, e.from, e.to])).toEqual([
      ['label', null, 'api'],
      ['label', 'bug', null]
    ])
  })

  it('records nothing when the labels are the same, in any order', async () => {
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', labelIds: ['bug', 'ui'] })

    await updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { labelIds: ['ui', 'bug'] })

    expect((await getIssueTimeline(deps, 'ana', 'acme-rocket', 'AR-1')).filter(e => e.kind === 'activity')).toEqual([])
  })

  it('only takes labels of the issue\'s workspace', async () => {
    await expect(createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', labelIds: ['theirs'] })).rejects.toMatchObject({ code: 'invalid' })
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One' })
    await expect(updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { labelIds: ['bug', 'nope'] })).rejects.toMatchObject({ code: 'invalid' })
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).labelIds).toEqual([])
  })

  it('keeps the labels of an issue in the trash', async () => {
    await createIssue(deps, 'ana', 'acme-rocket', 'AR', { title: 'One', labelIds: ['bug'] })
    await deleteIssue(deps, 'ana', 'acme-rocket', 'AR-1')

    expect((await listDeletedIssues(deps, 'ana', 'acme-rocket'))[0]!.labelIds).toEqual(['bug'])
    await expect(updateIssue(deps, 'ana', 'acme-rocket', 'AR-1', { labelIds: [] })).rejects.toMatchObject({ code: 'conflict' })
    expect((await getIssue(deps, 'ana', 'acme-rocket', 'AR-1')).labelIds).toEqual(['bug'])
  })
})
