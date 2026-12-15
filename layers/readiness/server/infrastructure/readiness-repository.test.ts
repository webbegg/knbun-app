import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { READINESS_FIELDS } from '../../shared/readiness'
import type { ReadinessScores } from '../../shared/readiness'
import { issueDescriptionProposals, issueReadiness, issueTriageSuggestions } from '../db/schema'
import { createReadinessRepository } from './readiness-repository'

// The readiness tables (M5 S2): one row per issue beside it, gone with the issue.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const scores = (score: 0 | 1 | 2): ReadinessScores =>
  Object.fromEntries(READINESS_FIELDS.map(field => [field, { score, reason: `About ${field}` }])) as ReadinessScores

describe('readiness repository', () => {
  let db: Db
  let app: App
  let issueId: string

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x', emailVerifiedAt: new Date() })
    app = makeTestApp(db)
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    const issue = await (await callApi(app, 'POST', `/api/workspaces/acme/teams/${created.team.key}/issues`, { as: ana, body: { title: 'Add search' } })).json()
    issueId = issue.id
  })
  afterEach(() => app.dispose())

  it('reads nothing for an issue never scored', async () => {
    expect(await createReadinessRepository(db).find(issueId)).toBeUndefined()
  })

  it('stores a score, then replaces it with the next one (one row per issue)', async () => {
    const repository = createReadinessRepository(db)
    await repository.saveScore(issueId, { scores: scores(2), total: 18, verdict: 'ready', textHash: 'h1', runId: null, at: 1000 })
    expect(await repository.find(issueId)).toEqual({
      issueId, state: 'scored', scores: scores(2), total: 18, verdict: 'ready', abstainReason: null, scoredTextHash: 'h1', scoredAt: 1000, requestedAt: null, runId: null
    })

    await repository.saveScore(issueId, { scores: scores(0), total: 0, verdict: 'needsInfo', textHash: 'h2', runId: null, at: 2000 })
    expect(await repository.find(issueId)).toMatchObject({ state: 'scored', total: 0, verdict: 'needsInfo', scoredTextHash: 'h2', scoredAt: 2000 })
    expect(await db.select().from(issueReadiness)).toHaveLength(1)
  })

  it('marks a check pending, keeping the last scores, and a score clears it', async () => {
    const repository = createReadinessRepository(db)
    await repository.markPending(issueId, 500)
    expect(await repository.find(issueId)).toMatchObject({ state: 'pending', scores: null, requestedAt: 500 })

    await repository.saveScore(issueId, { scores: scores(2), total: 18, verdict: 'ready', textHash: 'h1', runId: null, at: 1000 })
    await repository.markPending(issueId, 1500)
    expect(await repository.find(issueId)).toMatchObject({ state: 'pending', scores: scores(2), verdict: 'ready', requestedAt: 1500 })
    await repository.saveScore(issueId, { scores: scores(1), total: 9, verdict: 'needsInfo', textHash: 'h2', runId: null, at: 2000 })
    expect(await repository.find(issueId)).toMatchObject({ state: 'scored', requestedAt: null })
  })

  it('keeps the earlier scores on an abstain, saying why', async () => {
    const repository = createReadinessRepository(db)
    await repository.saveScore(issueId, { scores: scores(2), total: 18, verdict: 'ready', textHash: 'h1', runId: null, at: 1000 })
    await repository.saveAbstain(issueId, { reason: 'The answer was not a score', at: 2000 })
    expect(await repository.find(issueId)).toMatchObject({ state: 'abstained', abstainReason: 'The answer was not a score', scores: scores(2), verdict: 'ready', requestedAt: null })
  })

  it('goes with its issue: readiness, suggestions and description proposals', async () => {
    await createReadinessRepository(db).saveScore(issueId, { scores: scores(2), total: 18, verdict: 'ready', textHash: 'h1', runId: null, at: 1000 })
    await db.insert(issueTriageSuggestions).values({ id: 's1', issueId, field: 'priority', value: '2', reason: 'Users wait on it' })
    await db.insert(issueDescriptionProposals).values({ id: 'p1', issueId, baseDescription: '', description: 'Better', why: 'Clearer' })

    await db.run(sql`PRAGMA foreign_keys = ON`)
    await db.run(sql`DELETE FROM issues WHERE id = ${issueId}`)

    expect(await db.select().from(issueReadiness)).toEqual([])
    expect(await db.select().from(issueTriageSuggestions).where(eq(issueTriageSuggestions.issueId, issueId))).toEqual([])
    expect(await db.select().from(issueDescriptionProposals)).toEqual([])
  })
})
