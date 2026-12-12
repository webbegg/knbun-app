import { beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { projectMembers, projects, teamMembers, teams, workflowStates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/facades'
import { issueActivity, issues } from '#layers/issues/server/db/schema'
import { membershipTopic } from '#layers/core/shared/realtime'
import { createMemberRepository } from '../infrastructure/member-repository'
import { changeMemberRole, listMembers, removeMember } from './facades'
import type { MemberDeps } from './facades'

describe('members', () => {
  let db: Db
  let deps: MemberDeps
  let workspaceId: string
  let revoked: string[]
  const clock = Date.UTC(2026, 11, 11)

  const roleOf = async (userId: string) => {
    const [row] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    return row?.role
  }

  beforeEach(async () => {
    db = await createTestDb()
    revoked = []
    deps = { members: createMemberRepository(db), workspaces: createWorkspaceRepository(db), events: { revoke: topic => revoked.push(topic) }, now: () => clock }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'max', email: 'max@example.com', name: 'Max', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' },
      { id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: '', kind: 'agent' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    workspaceId = workspace.id
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: 'max', role: 'admin' },
      { workspaceId, userId: 'mia', role: 'member' },
      { workspaceId, userId: 'bot', role: 'member' }
    ])
    const [team] = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId))
    await db.insert(teamMembers).values(['max', 'mia', 'bot'].map(userId => ({ teamId: team!.id, userId })))
  })

  describe('listMembers', () => {
    it('lists people and agents with their roles, to any member', async () => {
      const members = await listMembers(deps, 'mia', 'acme')

      expect(members.map(m => [m.name, m.role, m.kind])).toEqual([
        ['Ana', 'owner', 'human'],
        ['Bot', 'member', 'agent'],
        ['Max', 'admin', 'human'],
        ['Mia', 'member', 'human']
      ])
      expect(members[0]).toMatchObject({ id: 'ana', email: 'ana@example.com', joinedAt: expect.any(Number) })
    })

    it('hides the workspace from outsiders', async () => {
      await expect(listMembers(deps, 'eve', 'acme')).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  describe('changeMemberRole', () => {
    it('lets an owner promote someone to owner', async () => {
      expect(await changeMemberRole(deps, 'ana', 'acme', 'mia', { role: 'owner' })).toMatchObject({ id: 'mia', role: 'owner' })
      expect(await roleOf('mia')).toBe('owner')
    })

    it('lets an admin demote another admin, but not touch owners', async () => {
      await db.update(workspaceMembers).set({ role: 'admin' }).where(eq(workspaceMembers.userId, 'mia'))

      await changeMemberRole(deps, 'max', 'acme', 'mia', { role: 'member' })
      expect(await roleOf('mia')).toBe('member')
      await expect(changeMemberRole(deps, 'max', 'acme', 'ana', { role: 'member' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(changeMemberRole(deps, 'max', 'acme', 'mia', { role: 'owner' })).rejects.toMatchObject({ code: 'forbidden' })
    })

    it('refuses members, agents, unknown people and unknown roles', async () => {
      await expect(changeMemberRole(deps, 'mia', 'acme', 'max', { role: 'member' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(changeMemberRole(deps, 'ana', 'acme', 'bot', { role: 'admin' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(changeMemberRole(deps, 'ana', 'acme', 'eve', { role: 'admin' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(changeMemberRole(deps, 'ana', 'acme', 'mia', { role: 'boss' as 'admin' })).rejects.toMatchObject({ code: 'invalid' })
      await expect(changeMemberRole(deps, 'eve', 'acme', 'mia', { role: 'boss' as 'admin' })).rejects.toMatchObject({ code: 'invalid' })
      await expect(changeMemberRole(deps, 'eve', 'acme', 'mia', { role: 'admin' })).rejects.toMatchObject({ code: 'not_found' })
    })

    it('never demotes the last owner', async () => {
      await expect(changeMemberRole(deps, 'ana', 'acme', 'ana', { role: 'admin' }))
        .rejects.toMatchObject({ code: 'conflict', message: 'A workspace needs at least one owner' })
      expect(await roleOf('ana')).toBe('owner')
    })

    // The in-memory DB runs these one after the other; what makes it race-safe is that
    // the owner check lives in the same UPDATE statement (see member-repository).
    it('lets one of two owners step down, but not both', async () => {
      await changeMemberRole(deps, 'ana', 'acme', 'max', { role: 'owner' })

      const results = await Promise.allSettled([
        changeMemberRole(deps, 'ana', 'acme', 'ana', { role: 'admin' }),
        changeMemberRole(deps, 'max', 'acme', 'max', { role: 'admin' })
      ])

      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      expect([await roleOf('ana'), await roleOf('max')].filter(r => r === 'owner')).toHaveLength(1)
    })
  })

  describe('removeMember', () => {
    it('removes someone from the workspace and its teams, and unassigns their issues', async () => {
      const [team] = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId))
      const [state] = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team!.id)).limit(1)
      await db.insert(issues).values({ id: 'i1', teamId: team!.id, number: 1, title: 'Fix', stateId: state!.id, assigneeId: 'mia', creatorId: 'ana' })

      await removeMember(deps, 'max', 'acme', 'mia')

      expect(await roleOf('mia')).toBeUndefined()
      expect(await db.select().from(teamMembers).where(eq(teamMembers.userId, 'mia'))).toEqual([])
      const [issue] = await db.select().from(issues).where(eq(issues.id, 'i1'))
      expect(issue!.assigneeId).toBeNull()
      expect(await db.select({ actorId: issueActivity.actorId, field: issueActivity.field, from: issueActivity.from, to: issueActivity.to }).from(issueActivity))
        .toEqual([{ actorId: 'max', field: 'assignee', from: 'mia', to: null }])
      await expect(listMembers(deps, 'mia', 'acme')).rejects.toMatchObject({ code: 'not_found' })
    })

    it('takes them off the workspace\'s projects, and only those', async () => {
      await db.insert(projects).values({ id: 'p1', workspaceId, name: 'Launch', status: 'planned' })
      const { workspace: other } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'mia', { name: 'Mine', slug: 'mine' })
      await db.insert(projects).values({ id: 'p2', workspaceId: other.id, name: 'Own', status: 'planned' })
      await db.insert(projectMembers).values([{ projectId: 'p1', userId: 'mia' }, { projectId: 'p1', userId: 'max' }, { projectId: 'p2', userId: 'mia' }])

      await removeMember(deps, 'ana', 'acme', 'mia')

      expect((await db.select().from(projectMembers)).map(m => [m.projectId, m.userId]).sort())
        .toEqual([['p1', 'max'], ['p2', 'mia']])
    })

    it('keeps their projects when the removal is refused', async () => {
      await db.insert(projects).values({ id: 'p1', workspaceId, name: 'Launch', status: 'planned' })
      await db.insert(projectMembers).values({ projectId: 'p1', userId: 'ana' })
      await expect(removeMember(deps, 'ana', 'acme', 'ana')).rejects.toMatchObject({ code: 'conflict' })
      expect(await db.select().from(projectMembers)).toHaveLength(1)
    })

    it('lets a member leave', async () => {
      await removeMember(deps, 'mia', 'acme', 'mia')
      expect(await roleOf('mia')).toBeUndefined()
    })

    it('cuts off the live updates of whoever left, and only them', async () => {
      await removeMember(deps, 'ana', 'acme', 'mia')
      await expect(removeMember(deps, 'ana', 'acme', 'ana')).rejects.toMatchObject({ code: 'conflict' })

      expect(revoked).toEqual([membershipTopic(workspaceId, 'mia')])
    })

    it('refuses what the role rules refuse', async () => {
      await expect(removeMember(deps, 'mia', 'acme', 'max')).rejects.toMatchObject({ code: 'forbidden' })
      await expect(removeMember(deps, 'max', 'acme', 'ana')).rejects.toMatchObject({ code: 'forbidden' })
      await expect(removeMember(deps, 'ana', 'acme', 'bot')).rejects.toMatchObject({ code: 'forbidden' })
      await expect(removeMember(deps, 'ana', 'acme', 'eve')).rejects.toMatchObject({ code: 'not_found' })
      expect(await roleOf('max')).toBe('admin')
    })

    it('never removes the last owner, not even when they try to leave', async () => {
      await expect(removeMember(deps, 'ana', 'acme', 'ana'))
        .rejects.toMatchObject({ code: 'conflict', message: 'A workspace needs at least one owner' })
      expect(await roleOf('ana')).toBe('owner')
    })
  })
})
