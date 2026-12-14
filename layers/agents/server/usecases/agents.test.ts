import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { authenticateToken, issueSessionToken } from '#layers/auth/server/usecases/tokens-testing'
import { eq } from 'drizzle-orm'
import { projectMembers, projects, teams, workflowStates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { issueActivity, issues } from '#layers/issues/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createAgentRepository } from '../infrastructure/agent-repository'
import { createAgent, createAgentToken, listAgents, removeAgent, revokeAgentToken } from './testing'
import type { AgentDeps } from './testing'

describe('agents', () => {
  let db: Db
  let deps: AgentDeps
  let workspaces: ReturnType<typeof createWorkspaceRepository>
  let workspaceId: string

  beforeEach(async () => {
    db = await createTestDb()
    workspaces = createWorkspaceRepository(db)
    deps = { agents: createAgentRepository(db), workspaces, tokens: { tokens: createTokenRepository(db) } }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'out', email: 'out@example.com', name: 'Out', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces }, 'ana', { name: 'Acme', slug: 'acme' })
    workspaceId = workspace.id
    await db.insert(workspaceMembers).values({ workspaceId, userId: 'mia', role: 'member' })
  })

  it('creates an agent that belongs to every team and authenticates with its token', async () => {
    const { agent, token } = await createAgent(deps, 'ana', 'acme', { name: '  Claude  ' })

    expect(agent).toEqual({ id: expect.any(String), name: 'Claude', createdAt: expect.any(Number), tokens: [expect.objectContaining({ name: 'Default', userId: agent.id })] })
    expect(await authenticateToken(deps.tokens, token)).toEqual({ userId: agent.id, sessionId: null })
    const membership = await deps.workspaces.findMembership('acme', agent.id)
    expect(membership?.role).toBe('member')
    expect(await workspaces.listTeamsWithStates(workspaceId, agent.id)).toHaveLength(1)
  })

  it('does not put a new agent in archived teams', async () => {
    await db.insert(teams).values({ id: 'old', workspaceId, name: 'Old', key: 'OLD', archivedAt: new Date() })

    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })

    expect((await workspaces.listTeamsWithStates(workspaceId, agent.id)).map(t => t.key)).toEqual(['ACM'])
  })

  it('lists only agents, with their active tokens', async () => {
    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })
    await createAgentToken(deps, 'ana', 'acme', agent.id, { name: 'CI' })

    const listed = await listAgents(deps, 'ana', 'acme')

    expect(listed.map(a => a.name)).toEqual(['Claude'])
    expect(listed[0]?.tokens.map(t => t.name)).toEqual(['Default', 'CI'])
  })

  it('lets only owners and admins manage agents, and hides the workspace from outsiders', async () => {
    await expect(createAgent(deps, 'mia', 'acme', { name: 'Bot' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(listAgents(deps, 'mia', 'acme')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(listAgents(deps, 'out', 'acme')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('agents cannot create other agents', async () => {
    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })

    await expect(createAgent(deps, agent.id, 'acme', { name: 'Clone' })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('revokes one token without touching the others', async () => {
    const { agent, token } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })
    const second = await createAgentToken(deps, 'ana', 'acme', agent.id, { name: 'CI' })

    await revokeAgentToken(deps, 'ana', 'acme', agent.id, agent.tokens[0]!.id)

    await expect(authenticateToken(deps.tokens, token)).rejects.toMatchObject({ code: 'unauthorized' })
    expect((await authenticateToken(deps.tokens, second.token)).userId).toBe(agent.id)
  })

  it('lists an agent\'s regular tokens, never its session tokens (M2 D7)', async () => {
    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })
    await issueSessionToken(deps.tokens, agent.id, 'sess-1', Date.now() + 60_000)

    expect((await listAgents(deps, 'ana', 'acme'))[0]!.tokens.map(t => t.name)).toEqual(['Default'])
  })

  it('only touches agents of this workspace', async () => {
    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })

    for (const target of ['ana', 'mia', 'nobody']) {
      await expect(createAgentToken(deps, 'ana', 'acme', target, { name: 'x' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(removeAgent(deps, 'ana', 'acme', target)).rejects.toMatchObject({ code: 'not_found' })
    }
    await expect(revokeAgentToken(deps, 'ana', 'acme', 'mia', agent.tokens[0]!.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('removing an agent revokes its tokens and its access, but keeps its name for history', async () => {
    const { agent, token } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })

    await removeAgent(deps, 'ana', 'acme', agent.id)

    await expect(authenticateToken(deps.tokens, token)).rejects.toMatchObject({ code: 'unauthorized' })
    expect(await deps.workspaces.findMembership('acme', agent.id)).toBeUndefined()
    expect(await workspaces.listTeamsWithStates(workspaceId, agent.id)).toEqual([])
    expect(await listAgents(deps, 'ana', 'acme')).toEqual([])
    expect(await db.select().from(users)).toContainEqual(expect.objectContaining({ id: agent.id, name: 'Claude' }))
  })

  it('removing an agent takes it off the workspace\'s projects', async () => {
    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })
    await db.insert(projects).values({ id: 'p1', workspaceId, name: 'Launch', status: 'planned' })
    await db.insert(projectMembers).values([{ projectId: 'p1', userId: agent.id }, { projectId: 'p1', userId: 'mia' }])

    await removeAgent(deps, 'ana', 'acme', agent.id)

    expect((await db.select().from(projectMembers)).map(m => m.userId)).toEqual(['mia'])
  })

  it('removing an agent unassigns its issues, recorded as done by whoever removed it', async () => {
    const { agent } = await createAgent(deps, 'ana', 'acme', { name: 'Claude' })
    const [team] = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId))
    const [state] = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team!.id)).limit(1)
    await db.insert(issues).values([
      { id: 'i1', teamId: team!.id, number: 1, title: 'Agent work', stateId: state!.id, assigneeId: agent.id, creatorId: 'ana' },
      { id: 'i2', teamId: team!.id, number: 2, title: 'Mia work', stateId: state!.id, assigneeId: 'mia', creatorId: 'ana' }
    ])

    await removeAgent(deps, 'ana', 'acme', agent.id)

    const rows = await db.select({ id: issues.id, assigneeId: issues.assigneeId }).from(issues).orderBy(issues.id)
    expect(rows).toEqual([{ id: 'i1', assigneeId: null }, { id: 'i2', assigneeId: 'mia' }])
    expect(await db.select({ issueId: issueActivity.issueId, actorId: issueActivity.actorId, field: issueActivity.field, from: issueActivity.from, to: issueActivity.to }).from(issueActivity))
      .toEqual([{ issueId: 'i1', actorId: 'ana', field: 'assignee', from: agent.id, to: null }])
  })

  it('rejects empty or overlong names', async () => {
    for (const name of ['', '   ', 'x'.repeat(49), 'me', 'None', 'unassigned']) {
      await expect(createAgent(deps, 'ana', 'acme', { name })).rejects.toMatchObject({ code: 'invalid' })
    }
  })
})
