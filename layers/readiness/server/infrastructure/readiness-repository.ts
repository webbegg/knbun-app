import { eq } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import type { ReadinessScores } from '../../shared/readiness'
import type { ReadinessRecord, ReadinessRepository } from '../domain/ports'
import { issueReadiness } from '../db/schema'

const parseScores = (value: string | null): ReadinessScores | null => value === null ? null : JSON.parse(value) as ReadinessScores

export function createReadinessRepository(db: Db): ReadinessRepository {
  const r = issueReadiness
  return {
    async find(issueId) {
      const [row] = await db.select().from(r).where(eq(r.issueId, issueId)).limit(1)
      if (!row) {
        return undefined
      }
      const { updatedAt: _updated, scores, ...rest } = row
      return { ...rest, scores: parseScores(scores) } satisfies ReadinessRecord
    },

    async saveScore(issueId, { scores, total, verdict, textHash, runId, at }) {
      const values = {
        state: 'scored' as const, scores: JSON.stringify(scores), total, verdict, abstainReason: null,
        scoredTextHash: textHash, scoredAt: at, requestedAt: null, runId, updatedAt: new Date(at)
      }
      await db.insert(r).values({ issueId, ...values }).onConflictDoUpdate({ target: r.issueId, set: values })
    },

    async saveAbstain(issueId, { reason, at }) {
      const values = { state: 'abstained' as const, abstainReason: reason, requestedAt: null, updatedAt: new Date(at) }
      await db.insert(r).values({ issueId, ...values }).onConflictDoUpdate({ target: r.issueId, set: values })
    },

    async markPending(issueId, at) {
      const values = { state: 'pending' as const, requestedAt: at, updatedAt: new Date(at) }
      await db.insert(r).values({ issueId, ...values }).onConflictDoUpdate({ target: r.issueId, set: values })
    }
  }
}
