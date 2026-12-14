import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaces } from '#layers/workspace/server/db/schema'
import type { NewSession } from '../domain/ports'
import { createSessionRepository } from './session-repository'

const NOW = 1_000_000
const FAR = NOW + 100 * 365 * 24 * 60 * 60 * 1000

const session = (id: string, over: Partial<NewSession> = {}): NewSession => ({
  id,
  workspaceId: 'w',
  agentId: 'bot',
  createdBy: 'ana',
  targetKind: 'project',
  targetLabel: 'Site',
  targetIssueId: null,
  teamId: null,
  projectId: null,
  tool: 'knbun',
  kind: 'chat',
  createdAt: NOW,
  expiresAt: FAR,
  ...over
})

describe('session repository: the open-session cap (M4 S1)', () => {
  let db: Db

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'bot', email: 'bot@agents.test', name: 'Claude', passwordHash: 'x' }
    ])
    await db.insert(workspaces).values({ id: 'w', name: 'Acme', slug: 'acme' })
  })

  it('does not count open evaluation sessions toward the cap', async () => {
    const repository = createSessionRepository(db)
    const evaluation = { kind: 'evaluation' as const, targetKind: 'idea' as const, targetLabel: 'An idea', targetIdeaId: 'i1', createdBy: null }

    expect(await repository.create(session('e1', evaluation), 1, NOW)).toBe(true)
    expect(await repository.create(session('e2', { ...evaluation, targetIdeaId: 'i2' }), 1, NOW)).toBe(true)
    // Two open evaluations, and the cap of 1 still has room for a chat.
    expect(await repository.create(session('c1'), 1, NOW)).toBe(true)
    expect(await repository.create(session('c2'), 1, NOW)).toBe(false)
  })

  it('stores an evaluation session with its idea target and no creator', async () => {
    const repository = createSessionRepository(db)
    await repository.create(session('e1', { kind: 'evaluation', targetKind: 'idea', targetLabel: 'An idea', targetIdeaId: 'i1', createdBy: null }), 10, NOW)

    const stored = await repository.find('e1')
    expect(stored).toMatchObject({ kind: 'evaluation', targetKind: 'idea', targetLabel: 'An idea', targetIdeaId: 'i1', createdBy: null })
  })
})
