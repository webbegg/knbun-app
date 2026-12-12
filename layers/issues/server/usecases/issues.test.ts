import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '#layers/core/server/db/client'
import { createTestDb } from '#layers/core/server/db/testing'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { eq } from 'drizzle-orm'
import { teamMembers, teams, workspaceMembers } from '#layers/workspace/server/db/schema'
import { membershipTopic, workspaceTopic } from '#layers/core/shared/realtime'
import { createCommentRepository } from '../infrastructure/comment-repository'
import { issueActivity, issueComments, issues } from '../db/schema'
import { createWorkspace, getWorkspaceShell } from '#layers/workspace/server/usecases/facades'
import { createIssueRepository } from '../infrastructure/issue-repository'
import { addComment, createIssue, deleteComment, deleteIssue, getIssue, getIssueTimeline, listDeletedIssues, listEventTopics, listTeamIssues, purgeDeletedIssues, restoreIssue, TRASH_DAYS, updateComment, updateIssue } from './facades'
import type { IssueChange } from '../../shared/events'
import type { IssueDeps } from './facades'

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

  it('keeps an archived team\'s issues readable but refuses every change to them', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Kept' })
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Trashed' })
    await deleteIssue(deps, ana, 'acme-rocket', 'AR-2')
    const comment = await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'Hi' })
    await db.update(teams).set({ archivedAt: new Date() }).where(eq(teams.key, 'AR'))
    published = []
    const frozen = { code: 'conflict', message: 'AR is archived. Unarchive it first.' }

    expect((await listTeamIssues(deps, ana, 'acme-rocket', 'AR')).map(i => i.title)).toEqual(['Kept'])
    expect((await getIssue(deps, ana, 'acme-rocket', 'AR-1')).title).toBe('Kept')
    await expect(getIssueTimeline(deps, ana, 'acme-rocket', 'AR-1')).resolves.toBeDefined()
    await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'New' })).rejects.toMatchObject(frozen)
    await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { priority: 1 })).rejects.toMatchObject(frozen)
    await expect(deleteIssue(deps, ana, 'acme-rocket', 'AR-1')).rejects.toMatchObject(frozen)
    await expect(restoreIssue(deps, ana, 'acme-rocket', 'AR-2')).rejects.toMatchObject(frozen)
    await expect(addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'More' })).rejects.toMatchObject(frozen)
    await expect(updateComment(deps, ana, 'acme-rocket', 'AR-1', comment.id, { body: 'Edit' })).rejects.toMatchObject(frozen)
    await expect(deleteComment(deps, ana, 'acme-rocket', 'AR-1', comment.id)).rejects.toMatchObject(frozen)
    expect(published).toEqual([])
    expect((await getIssue(deps, ana, 'acme-rocket', 'AR-1')).priority).toBe(0)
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

  describe('trash', () => {
    const titles = async () => (await listTeamIssues(deps, ana, 'acme-rocket', 'AR')).map(i => i.identifier)

    it('moves a deleted issue out of the list, and never hands its number out again', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Two' })

      const deleted = await deleteIssue(deps, ana, 'acme-rocket', 'AR-2')

      expect(deleted).toMatchObject({ identifier: 'AR-2', deletedBy: ana })
      expect(deleted.deletedAt).toEqual(expect.any(Number))
      expect(await titles()).toEqual(['AR-1'])
      expect((await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Three' })).identifier).toBe('AR-3')
    })

    it('catches up if the counter is ever behind the numbers in use, instead of failing', async () => {
      // E.g. an instance still on the old code created issues after the backfill ran.
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Two' })
      await db.update(teams).set({ issueCounter: 0 })

      expect((await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Three' })).identifier).toBe('AR-3')
      expect((await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Four' })).identifier).toBe('AR-4')
    })

    it('never writes to an issue that went to the trash after it was checked', async () => {
      const issue = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      await deps.issues.trash(issue.id, ana) // A racing delete, after updateIssue's check.

      expect(await deps.issues.update(issue.id, { title: 'Late' }, { actorId: ana, changes: [{ field: 'title', from: 'One', to: 'Late' }] })).toBeUndefined()

      expect(await getIssue(deps, ana, 'acme-rocket', 'AR-1')).toMatchObject({ title: 'One' })
      expect(await db.select().from(issueActivity)).toEqual([])
    })

    it('says so when the chosen parent is in the trash', async () => {
      const parent = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Parent' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')

      await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', parentId: parent.id })).rejects.toThrow('AR-1 is deleted')
    })

    it('keeps numbers unique after the trash is purged', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(await purgeDeletedIssues(deps.issues, Date.now() + (TRASH_DAYS + 1) * 86_400_000)).toBe(1)

      await expect(getIssue(deps, ana, 'acme-rocket', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
      expect((await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Two' })).identifier).toBe('AR-2')
    })

    it('keeps an archived team\'s trash until the team is unarchived', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Old' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')
      await db.update(teams).set({ archivedAt: new Date() }).where(eq(teams.key, 'AR'))
      const later = Date.now() + (TRASH_DAYS + 1) * 86_400_000

      expect(await purgeDeletedIssues(deps.issues, later)).toBe(0)

      await db.update(teams).set({ archivedAt: null }).where(eq(teams.key, 'AR'))
      expect(await purgeDeletedIssues(deps.issues, later)).toBe(1)
    })

    it('purges only what has been in the trash long enough, with its comments', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Old' })
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Kept' })
      await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'Bye' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(await purgeDeletedIssues(deps.issues, Date.now() + (TRASH_DAYS - 1) * 86_400_000)).toBe(0)
      expect(await purgeDeletedIssues(deps.issues, Date.now() + (TRASH_DAYS + 1) * 86_400_000)).toBe(1)

      expect(await titles()).toEqual(['AR-2'])
      expect(await db.select().from(issueComments)).toEqual([])
    })

    it('still shows a deleted issue by its identifier, but refuses changes until it is restored', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      const comment = await addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'Hi' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(await getIssue(deps, ana, 'acme-rocket', 'AR-1')).toMatchObject({ title: 'One', deletedBy: ana })
      expect(await getIssueTimeline(deps, ana, 'acme-rocket', 'AR-1')).toHaveLength(2)
      await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { priority: 1 })).rejects.toMatchObject({ code: 'conflict' })
      await expect(addComment(deps, ana, 'acme-rocket', 'AR-1', { body: 'x' })).rejects.toMatchObject({ code: 'conflict' })
      await expect(updateComment(deps, ana, 'acme-rocket', 'AR-1', comment.id, { body: 'x' })).rejects.toMatchObject({ code: 'conflict' })
      await expect(deleteComment(deps, ana, 'acme-rocket', 'AR-1', comment.id)).rejects.toMatchObject({ code: 'conflict' })

      const restored = await restoreIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(restored).toMatchObject({ identifier: 'AR-1', deletedAt: null, deletedBy: null })
      expect(await titles()).toEqual(['AR-1'])
      expect(await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { priority: 1 })).toMatchObject({ priority: 1 })
    })

    it('treats deleting or restoring twice as done', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      const first = await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')
      published = []

      expect(await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')).toMatchObject({ deletedAt: first.deletedAt })
      await restoreIssue(deps, ana, 'acme-rocket', 'AR-1')
      await restoreIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(published).toHaveLength(1)
    })

    it('lists the trash of your own teams, newest first', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Two' })
      await createIssue(deps, bob, 'bobco', 'BOB', { title: 'Bob’s' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-2')
      await deleteIssue(deps, bob, 'bobco', 'BOB-1')
      // Same millisecond is possible: make the order explicit.
      await db.update(issues).set({ deletedAt: new Date(1_000) }).where(eq(issues.number, 1))

      expect((await listDeletedIssues(deps, ana, 'acme-rocket')).map(i => i.identifier)).toEqual(['AR-2', 'AR-1'])
      await expect(listDeletedIssues(deps, bob, 'acme-rocket')).rejects.toMatchObject({ code: 'not_found' })
    })

    it('hides deletion from people outside the team', async () => {
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

      await expect(deleteIssue(deps, bob, 'acme-rocket', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')
      await expect(restoreIssue(deps, bob, 'acme-rocket', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
    })

    it('detaches sub-issues while their parent is deleted, and reattaches them on restore', async () => {
      const parent = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Parent' })
      await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Child', parentId: parent.id })

      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(await getIssue(deps, ana, 'acme-rocket', 'AR-2')).toMatchObject({ parentId: null })
      expect((await listTeamIssues(deps, ana, 'acme-rocket', 'AR'))[0]).toMatchObject({ parentId: null })
      await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', parentId: parent.id })).rejects.toMatchObject({ code: 'invalid' })
      await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-2', { parentId: parent.id })).rejects.toMatchObject({ code: 'invalid' })

      await restoreIssue(deps, ana, 'acme-rocket', 'AR-1')

      expect(await getIssue(deps, ana, 'acme-rocket', 'AR-2')).toMatchObject({ parentId: parent.id })
    })

    it('refuses a parent change that would close a loop through a deleted issue', async () => {
      // A <- B <- C, then B is deleted; making A a sub-issue of C would loop once B is back.
      const a = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'A' })
      const b = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'B', parentId: a.id })
      const c = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'C', parentId: b.id })
      await deleteIssue(deps, ana, 'acme-rocket', 'AR-2')

      await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { parentId: c.id })).rejects.toMatchObject({ code: 'invalid' })
    })

    it('publishes deleting and restoring to the team', async () => {
      const issue = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })
      published = []

      await deleteIssue(deps, ana, 'acme-rocket', 'AR-1')
      await restoreIssue(deps, ana, 'acme-rocket', 'AR-1')

      const change = { topic: `team:${issue.teamId}`, change: { scope: 'issue', teamKey: 'AR', identifier: 'AR-1' } }
      expect(published).toEqual([change, change])
    })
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
        // Labels and projects belong to the whole workspace.
        topics: [`team:${issue.teamId}`, workspaceTopic(team!.workspaceId)],
        revokedTopic: membershipTopic(team!.workspaceId, ana)
      })
      await expect(listEventTopics(deps, bob, 'acme-rocket')).rejects.toMatchObject({ code: 'not_found' })
    })
  })
})
