import { beforeEach, describe, expect, it } from 'vitest'
import { and, asc, eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { teamMembers, teams, workflowStates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { issueActivity, issues } from '#layers/issues/server/db/schema'
import { membershipTopic } from '#layers/core/shared/realtime'
import { createTeamRepository } from '../infrastructure/team-repository'
import { addTeamMember, archiveTeam, createTeam, listTeams, removeTeamMember, renameTeam, unarchiveTeam } from './testing'
import type { TeamDeps } from './testing'

describe('teams', () => {
  let db: Db
  let deps: TeamDeps
  let workspaceId: string
  let revoked: string[]
  let published: string[]
  const clock = Date.UTC(2026, 11, 11)

  const teamId = async (key: string) => {
    const [row] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.workspaceId, workspaceId), eq(teams.key, key)))
    return row!.id
  }
  const membersOf = async (key: string) => {
    const rows = await db.select({ userId: teamMembers.userId }).from(teamMembers)
      .where(eq(teamMembers.teamId, await teamId(key))).orderBy(asc(teamMembers.userId))
    return rows.map(r => r.userId)
  }
  const addIssue = async (key: string, id: string, assigneeId: string) => {
    const team = await teamId(key)
    const [state] = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team)).limit(1)
    await db.insert(issues).values({ id, teamId: team, number: Number(id.slice(1)), title: id, stateId: state!.id, assigneeId, creatorId: 'ana' })
  }
  const assigneeOf = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0]!.assigneeId

  beforeEach(async () => {
    db = await createTestDb()
    revoked = []
    published = []
    deps = {
      teams: createTeamRepository(db),
      workspaces: createWorkspaceRepository(db),
      events: { revoke: topic => revoked.push(topic) },
      workspaceEvents: { publish: id => published.push(id) },
      now: () => clock
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'max', email: 'max@example.com', name: 'Max', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' }) // team ACM
    workspaceId = workspace.id
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' }) // team EVI
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: 'max', role: 'admin' },
      { workspaceId, userId: 'mia', role: 'member' }
    ])
    const acm = await teamId('ACM')
    await db.insert(teamMembers).values([{ teamId: acm, userId: 'max' }, { teamId: acm, userId: 'mia' }])
  })

  describe('listTeams', () => {
    it('shows every team to any member, joined or not', async () => {
      await createTeam(deps, 'max', 'acme', { name: 'Design', key: 'DES' })

      const list = await listTeams(deps, 'mia', 'acme')

      expect(list.map(t => [t.key, t.name, t.archived, t.memberIds])).toEqual([
        ['ACM', 'Acme', false, ['ana', 'max', 'mia']],
        ['DES', 'Design', false, ['max']]
      ])
    })

    it('hides the workspace from outsiders', async () => {
      await expect(listTeams(deps, 'eve', 'acme')).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  describe('createTeam', () => {
    it('creates a team with the default statuses and its creator in it', async () => {
      const team = await createTeam(deps, 'max', 'acme', { name: 'Design', key: 'des' })

      expect(team).toMatchObject({ name: 'Design', key: 'DES', memberIds: ['max'] })
      const states = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team.id)).orderBy(asc(workflowStates.position))
      expect(states.map(s => s.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled'])
      // The creator's live updates reconnect to include the new team.
      expect(revoked).toEqual([membershipTopic(workspaceId, 'max')])
    })

    it('refuses a key another team in the workspace already uses', async () => {
      await expect(createTeam(deps, 'ana', 'acme', { name: 'Again', key: 'acm' }))
        .rejects.toMatchObject({ code: 'conflict', message: 'Another team already uses the key ACM' })
      // Keys are per workspace.
      await expect(createTeam(deps, 'ana', 'acme', { name: 'Evil twin', key: 'EVI' })).resolves.toMatchObject({ key: 'EVI' })
    })

    it('is for owners and admins only, and checks its input', async () => {
      await expect(createTeam(deps, 'mia', 'acme', { name: 'Mine', key: 'MIN' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(createTeam(deps, 'eve', 'acme', { name: 'Evil', key: 'EV' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(createTeam(deps, 'ana', 'acme', { name: 'Bad', key: 'B4D' })).rejects.toMatchObject({ code: 'invalid' })
    })
  })

  describe('renameTeam', () => {
    it('changes the name and keeps the key', async () => {
      expect(await renameTeam(deps, 'max', 'acme', 'acm', { name: 'Rocket' })).toMatchObject({ key: 'ACM', name: 'Rocket' })
    })

    it('is for owners and admins of this workspace only', async () => {
      await expect(renameTeam(deps, 'mia', 'acme', 'ACM', { name: 'Mine' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(renameTeam(deps, 'ana', 'acme', 'EVI', { name: 'Taken' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(renameTeam(deps, 'eve', 'acme', 'ACM', { name: 'Taken' })).rejects.toMatchObject({ code: 'not_found' })
    })
  })

  describe('archiveTeam', () => {
    beforeEach(async () => {
      await createTeam(deps, 'ana', 'acme', { name: 'Design', key: 'DES' })
      published = []
    })

    it('archives a team and tells the workspace, and unarchiving brings it back', async () => {
      expect(await archiveTeam(deps, 'max', 'acme', 'des')).toMatchObject({ key: 'DES', archived: true })
      expect((await db.select().from(teams).where(eq(teams.key, 'DES')))[0]!.archivedAt).toEqual(new Date(clock))
      expect((await listTeams(deps, 'mia', 'acme')).map(t => [t.key, t.archived])).toEqual([['ACM', false], ['DES', true]])

      expect(await unarchiveTeam(deps, 'max', 'acme', 'DES')).toMatchObject({ key: 'DES', archived: false })
      expect(published).toEqual([workspaceId, workspaceId])
    })

    it('does nothing twice', async () => {
      await archiveTeam(deps, 'ana', 'acme', 'DES')
      await archiveTeam(deps, 'ana', 'acme', 'DES')
      await unarchiveTeam(deps, 'ana', 'acme', 'DES')
      await unarchiveTeam(deps, 'ana', 'acme', 'DES')

      expect(published).toEqual([workspaceId, workspaceId])
    })

    it('keeps at least one team that is not archived', async () => {
      await archiveTeam(deps, 'ana', 'acme', 'DES')

      await expect(archiveTeam(deps, 'ana', 'acme', 'ACM'))
        .rejects.toMatchObject({ code: 'conflict', message: 'A workspace needs at least one team that isn\'t archived' })
      expect((await listTeams(deps, 'ana', 'acme')).map(t => t.archived)).toEqual([false, true])
    })

    it('keeps one team even when the last two are archived at once', async () => {
      const results = await Promise.allSettled([archiveTeam(deps, 'ana', 'acme', 'ACM'), archiveTeam(deps, 'max', 'acme', 'DES')])

      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      expect((await listTeams(deps, 'ana', 'acme')).filter(t => !t.archived)).toHaveLength(1)
    })

    it('is for owners and admins of this workspace only', async () => {
      await expect(archiveTeam(deps, 'mia', 'acme', 'DES')).rejects.toMatchObject({ code: 'forbidden', message: 'Only owners and admins can archive teams' })
      // Unchanged wording for the older actions.
      await expect(renameTeam(deps, 'mia', 'acme', 'DES', { name: 'X' })).rejects.toMatchObject({ message: 'Only owners and admins can create and rename teams' })
      await expect(archiveTeam(deps, 'eve', 'acme', 'DES')).rejects.toMatchObject({ code: 'not_found' })
      await expect(archiveTeam(deps, 'ana', 'acme', 'EVI')).rejects.toMatchObject({ code: 'not_found' })
      await archiveTeam(deps, 'ana', 'acme', 'DES')
      await expect(unarchiveTeam(deps, 'mia', 'acme', 'DES')).rejects.toMatchObject({ code: 'forbidden' })
      expect(published).toEqual([workspaceId])
    })

    it('freezes the team: no renaming and nobody joins or leaves until it is unarchived', async () => {
      await archiveTeam(deps, 'ana', 'acme', 'DES')
      const frozen = { code: 'conflict', message: 'DES is archived. Unarchive it first.' }

      await expect(renameTeam(deps, 'ana', 'acme', 'DES', { name: 'Other' })).rejects.toMatchObject(frozen)
      await expect(addTeamMember(deps, 'mia', 'acme', 'DES', 'mia')).rejects.toMatchObject(frozen)
      await expect(removeTeamMember(deps, 'ana', 'acme', 'DES', 'ana')).rejects.toMatchObject(frozen)
      expect(await membersOf('DES')).toEqual(['ana'])
    })
  })

  describe('addTeamMember', () => {
    it('lets a member join a team on their own', async () => {
      await createTeam(deps, 'max', 'acme', { name: 'Design', key: 'DES' })
      revoked = []

      await addTeamMember(deps, 'mia', 'acme', 'DES', 'mia')

      expect(await membersOf('DES')).toEqual(['max', 'mia'])
      expect(revoked).toEqual([membershipTopic(workspaceId, 'mia')])
    })

    it('lets an admin add anyone in the workspace, once', async () => {
      await createTeam(deps, 'max', 'acme', { name: 'Design', key: 'DES' })

      revoked = []
      await addTeamMember(deps, 'max', 'acme', 'DES', 'ana')
      await addTeamMember(deps, 'max', 'acme', 'DES', 'ana')

      expect(await membersOf('DES')).toEqual(['ana', 'max'])
      expect(revoked).toEqual([membershipTopic(workspaceId, 'ana')])
    })

    it('refuses members adding others, and people outside the workspace', async () => {
      await createTeam(deps, 'max', 'acme', { name: 'Design', key: 'DES' })

      await expect(addTeamMember(deps, 'mia', 'acme', 'DES', 'ana')).rejects.toMatchObject({ code: 'forbidden' })
      await expect(addTeamMember(deps, 'max', 'acme', 'DES', 'eve')).rejects.toMatchObject({ code: 'not_found', message: 'Member not found' })
      await expect(addTeamMember(deps, 'eve', 'acme', 'DES', 'eve')).rejects.toMatchObject({ code: 'not_found' })
      expect(await membersOf('DES')).toEqual(['max'])
    })
  })

  describe('removeTeamMember', () => {
    it('takes someone off a team and unassigns their issues in that team only', async () => {
      await createTeam(deps, 'ana', 'acme', { name: 'Design', key: 'DES' })
      await addTeamMember(deps, 'ana', 'acme', 'DES', 'mia')
      await addIssue('ACM', 'i1', 'mia')
      await addIssue('DES', 'i2', 'mia')
      revoked = []

      await removeTeamMember(deps, 'max', 'acme', 'ACM', 'mia')

      expect(await membersOf('ACM')).toEqual(['ana', 'max'])
      expect(await assigneeOf('i1')).toBeNull()
      expect(await assigneeOf('i2')).toBe('mia')
      expect(await db.select({ issueId: issueActivity.issueId, actorId: issueActivity.actorId, field: issueActivity.field, from: issueActivity.from, to: issueActivity.to, at: issueActivity.createdAt }).from(issueActivity))
        .toEqual([{ issueId: 'i1', actorId: 'max', field: 'assignee', from: 'mia', to: null, at: new Date(clock) }])
      expect(revoked).toEqual([membershipTopic(workspaceId, 'mia')])
    })

    it('lets anyone leave a team, even the last one in it', async () => {
      await removeTeamMember(deps, 'mia', 'acme', 'ACM', 'mia')
      await removeTeamMember(deps, 'max', 'acme', 'ACM', 'max')
      await removeTeamMember(deps, 'ana', 'acme', 'ACM', 'ana')

      expect(await membersOf('ACM')).toEqual([])
      expect((await listTeams(deps, 'mia', 'acme')).map(t => t.key)).toEqual(['ACM'])
    })

    it('changes nothing for someone who is not in the team, even if issues there are still theirs', async () => {
      // E.g. an agent deleted on the agents page: off every team, still the assignee.
      await addIssue('ACM', 'i1', 'max')
      await db.delete(teamMembers).where(and(eq(teamMembers.teamId, await teamId('ACM')), eq(teamMembers.userId, 'max')))

      await expect(removeTeamMember(deps, 'ana', 'acme', 'ACM', 'max')).rejects.toMatchObject({ code: 'not_found' })

      expect(await assigneeOf('i1')).toBe('max')
      expect(await db.select().from(issueActivity)).toEqual([])
      expect(revoked).toEqual([])
    })

    it('refuses members removing others, and people not in the team', async () => {
      await createTeam(deps, 'max', 'acme', { name: 'Design', key: 'DES' })

      await expect(removeTeamMember(deps, 'mia', 'acme', 'ACM', 'max')).rejects.toMatchObject({ code: 'forbidden' })
      await expect(removeTeamMember(deps, 'max', 'acme', 'DES', 'mia')).rejects.toMatchObject({ code: 'not_found', message: 'Not in this team' })
      await expect(removeTeamMember(deps, 'ana', 'acme', 'EVI', 'eve')).rejects.toMatchObject({ code: 'not_found' })
      expect(await membersOf('ACM')).toEqual(['ana', 'max', 'mia'])
      expect(revoked).toEqual([membershipTopic(workspaceId, 'max')])
    })
  })
})
