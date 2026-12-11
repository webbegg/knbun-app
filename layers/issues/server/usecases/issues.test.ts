import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '#layers/core/server/db/client'
import { createTestDb } from '#layers/core/server/db/testing'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { eq } from 'drizzle-orm'
import { teamMembers, teams, workspaceMembers } from '#layers/workspace/server/db/schema'
import { membershipTopic } from '#layers/core/shared/realtime'
import { createCommentRepository } from '../infrastructure/comment-repository'
import { createWorkspace, getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { createIssueRepository } from '../infrastructure/issue-repository'
import { addComment, createIssue, deleteComment, getIssue, getIssueTimeline, listEventTopics, listTeamIssues, updateComment, updateIssue } from './issues'
import type { IssueChange } from '../../shared/events'
import type { IssueDeps } from './issues'

async function seedUser(db: Db, email: string) {
  const user = await createUserRepository(db).create({ id: crypto.randomUUID(), email, name: email, passwordHash: 'x' })
  return user!.id
}

describe('issue use-cases', () => {
  let deps: IssueDeps
  let ana: string
  let bob: string
  let states: { id: string, name: string }[]
  let db: Db
  let published: { topic: string, change: IssueChange }[]

  beforeEach(async () => {
    db = await createTestDb()
    published = []
    deps = {
      workspaces: createWorkspaceRepository(db),
      issues: createIssueRepository(db),
      comments: createCommentRepository(db),
      events: { publish: (topic, change) => published.push({ topic, change }) }
    }
    ana = await seedUser(db, 'ana@example.com')
    bob = await seedUser(db, 'bob@example.com')
    await createWorkspace(deps, ana, { name: 'Acme Rocket' }) // team AR
    await createWorkspace(deps, bob, { name: 'Bobco' })
    states = (await getWorkspaceShell(deps, ana, 'acme-rocket')).teams[0]!.states
  })

  const stateId = (name: string) => states.find(s => s.name === name)!.id

  /** Makes Bob a member of Ana's workspace and team AR. */
  async function bobJoinsAcme() {
    const shell = await getWorkspaceShell(deps, ana, 'acme-rocket')
    await db.insert(workspaceMembers).values({ workspaceId: shell.workspace.id, userId: bob, role: 'member' })
    await db.insert(teamMembers).values({ teamId: shell.teams[0]!.id, userId: bob })
  }

  it('numbers issues per team and defaults to the first workflow state', async () => {
    const first = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'First' })
    const second = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Second' })
    const other = await createIssue(deps, bob, 'bobco', 'BOB', { title: 'Elsewhere' })

    expect([first.identifier, second.identifier, other.identifier]).toEqual(['AR-1', 'AR-2', 'BOB-1'])
    expect(first).toMatchObject({ stateId: stateId('Backlog'), priority: 0, assigneeId: null, creatorId: ana })
  })

  it('lists a team’s issues', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    expect((await listTeamIssues(deps, ana, 'acme-rocket', 'AR')).map(i => i.title)).toEqual(['One'])
  })

  it('hides teams and issues from non-members as not found', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Secret' })

    await expect(listTeamIssues(deps, bob, 'acme-rocket', 'AR')).rejects.toMatchObject({ code: 'not_found' })
    await expect(createIssue(deps, bob, 'acme-rocket', 'AR', { title: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(getIssue(deps, bob, 'acme-rocket', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
    await expect(updateIssue(deps, bob, 'acme-rocket', 'AR-1', { priority: 1 })).rejects.toMatchObject({ code: 'not_found' })
    // Bob's own workspace cannot reach Ana's team either.
    await expect(getIssue(deps, bob, 'bobco', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('keeps same-key teams in different workspaces apart', async () => {
    await createWorkspace(deps, bob, { name: 'Acme Rover' }) // also team AR
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Ana only' })

    await expect(getIssue(deps, bob, 'acme-rover', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
    expect(await listTeamIssues(deps, bob, 'acme-rover', 'AR')).toEqual([])
  })

  it('treats an absurdly long identifier as not found', async () => {
    await expect(getIssue(deps, ana, 'acme-rocket', `AR-${'9'.repeat(400)}`)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('gets an issue by identifier', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    expect(await getIssue(deps, ana, 'acme-rocket', 'ar-1')).toMatchObject({ identifier: 'AR-1', title: 'One' })
    await expect(getIssue(deps, ana, 'acme-rocket', 'AR-9')).rejects.toMatchObject({ code: 'not_found' })
    await expect(getIssue(deps, ana, 'acme-rocket', 'nonsense')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('updates properties and bumps updatedAt', async () => {
    const created = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    const updated = await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: stateId('Done'), priority: 1, assigneeId: ana, title: 'Renamed' })

    expect(updated).toMatchObject({ stateId: stateId('Done'), priority: 1, assigneeId: ana, title: 'Renamed' })
    expect(updated.updatedAt).toBeGreaterThanOrEqual(created.updatedAt)
  })

  it('rejects a state from another team', async () => {
    const bobState = (await getWorkspaceShell(deps, bob, 'bobco')).teams[0]!.states[0]!.id
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', stateId: bobState })).rejects.toMatchObject({ code: 'invalid' })
    await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: bobState })).rejects.toMatchObject({ code: 'invalid' })
  })

  describe('sub-issues', () => {
    it('creates a sub-issue under a parent of the same team', async () => {
      const parent = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Parent' })
      const child = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Child', parentId: parent.id })

      expect(child.parentId).toBe(parent.id)
      expect(parent.parentId).toBeNull()
    })

    it('rejects an unknown parent or one from another team', async () => {
      const foreign = await createIssue(deps, bob, 'bobco', 'BOB', { title: 'Bob’s' })

      await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', parentId: foreign.id })).rejects.toMatchObject({ code: 'invalid' })
      await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', parentId: 'nope' })).rejects.toMatchObject({ code: 'invalid' })
    })

    it('re-parents and refuses cycles', async () => {
      const a = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'A' })
      const b = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'B', parentId: a.id })

      await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { parentId: b.id })).rejects.toMatchObject({ code: 'invalid' })
      await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { parentId: a.id })).rejects.toMatchObject({ code: 'invalid' })
      expect(await updateIssue(deps, ana, 'acme-rocket', 'AR-2', { parentId: null })).toMatchObject({ parentId: null })
    })
  })

  describe('timeline', () => {
    it('records property changes as activity after creation', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: stateId('Todo'), description: 'not tracked' })
      await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: stateId('Todo') }) // no-op

      const timeline = await getIssueTimeline(deps, ana, 'acme-rocket', 'AR-1')

      expect(timeline).toMatchObject([
        { kind: 'created', actorId: ana },
        { kind: 'activity', actorId: ana, field: 'state', from: stateId('Backlog'), to: stateId('Todo') }
      ])
    })

    it('is hidden from non-members', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

      await expect(getIssueTimeline(deps, bob, 'acme-rocket', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  describe('comments', () => {
    beforeEach(async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
    })

    it('adds comments to the timeline', async () => {
      const comment = await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: '  Looks good  ' })

      expect(comment).toMatchObject({ authorId: ana, body: 'Looks good' })
      expect((await getIssueTimeline(deps, ana, 'acme-rocket', 'AR-1')).at(-1)).toMatchObject({ kind: 'comment', id: comment.id })
    })

    it('lets only the author edit or delete a comment', async () => {
      await bobJoinsAcme()
      const comment = await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'Mine' })

      await expect(updateComment(deps, bob, 'acme-rocket', 'AR-1', comment.id, { body: 'Hijack' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(deleteComment(deps, bob, 'acme-rocket', 'AR-1', comment.id)).rejects.toMatchObject({ code: 'forbidden' })

      expect(await updateComment(deps, ana, 'acme-rocket', 'AR-1', comment.id, { body: 'Edited' })).toMatchObject({ body: 'Edited' })
      await deleteComment(deps, ana, 'acme-rocket', 'AR-1', comment.id)
      expect((await getIssueTimeline(deps, ana, 'acme-rocket', 'AR-1')).some(e => e.kind === 'comment')).toBe(false)
    })

    it('only reaches comments through their own issue', async () => {
      const comment = await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'On AR-1' })
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Two' })

      await expect(updateComment(deps, ana, 'acme-rocket', 'AR-2', comment.id, { body: 'x' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(deleteComment(deps, ana, 'acme-rocket', 'AR-2', comment.id)).rejects.toMatchObject({ code: 'not_found' })
    })

    it('hides comments from non-members', async () => {
      await expect(addComment(deps, bob, 'acme-rocket', 'AR-1', { body: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  it('only assigns team members', async () => {
    await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', assigneeId: bob })).rejects.toMatchObject({ code: 'invalid' })
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One', assigneeId: ana })

    await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { assigneeId: bob })).rejects.toMatchObject({ code: 'invalid' })
    expect(await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { assigneeId: null })).toMatchObject({ assigneeId: null })
  })

  describe('change events', () => {
    it('publishes each successful write to its team topic', async () => {
      const issue = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Live' })
      await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { priority: 2 })
      const comment = await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'Hi' })
      await updateComment(deps, ana, 'acme-rocket', 'AR-1', comment.id, { body: 'Hello' })
      await deleteComment(deps, ana, 'acme-rocket', 'AR-1', comment.id)

      const topic = `team:${issue.teamId}`
      expect(published).toEqual([
        { topic, change: { scope: 'issue', teamKey: 'AR', identifier: 'AR-1' } },
        { topic, change: { scope: 'issue', teamKey: 'AR', identifier: 'AR-1' } },
        { topic, change: { scope: 'timeline', teamKey: 'AR', identifier: 'AR-1' } },
        { topic, change: { scope: 'timeline', teamKey: 'AR', identifier: 'AR-1' } },
        { topic, change: { scope: 'timeline', teamKey: 'AR', identifier: 'AR-1' } }
      ])
    })

    it('publishes nothing when a write is rejected', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Live' })
      published = []

      await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: 'nope' })).rejects.toMatchObject({ code: 'invalid' })
      await expect(createIssue(deps, bob, 'acme-rocket', 'AR', { title: 'Intruder' })).rejects.toMatchObject({ code: 'not_found' })

      expect(published).toEqual([])
    })

    it('subscribes a member to their own teams only, and hides the workspace from others', async () => {
      const issue = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Live' })

      const [team] = await db.select({ workspaceId: teams.workspaceId }).from(teams).where(eq(teams.id, issue.teamId))

      expect(await listEventTopics(deps, ana, 'acme-rocket')).toEqual({
        topics: [`team:${issue.teamId}`],
        revokedTopic: membershipTopic(team!.workspaceId, ana)
      })
      await expect(listEventTopics(deps, bob, 'acme-rocket')).rejects.toMatchObject({ code: 'not_found' })
    })
  })
})
