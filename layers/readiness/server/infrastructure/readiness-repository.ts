import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm'
import { issues } from '#layers/issues/server/db/schema'
import { teams, workflowStates } from '#layers/workspace/server/db/schema'
import type { Db } from '#layers/core/server/db/client'
import type { ReadinessScores } from '../../shared/readiness'
import type { ReadinessRecord, ReadinessRepository } from '../domain/ports'
import { issueReadiness } from '../db/schema'

const parseScores = (value: string | null): ReadinessScores | null => value === null ? null : JSON.parse(value) as ReadinessScores

export function createReadinessRepository(db: Db): ReadinessRepository {
  const r = issueReadiness
  return {
    async issueForScoring(issueId) {
      const [row] = await db.select({
        issueId: issues.id, workspaceId: teams.workspaceId, teamId: teams.id, teamKey: teams.key, number: issues.number,
        title: issues.title, description: issues.description, stateType: workflowStates.type, deletedAt: issues.deletedAt
      }).from(issues)
        .innerJoin(teams, eq(teams.id, issues.teamId))
        .innerJoin(workflowStates, eq(workflowStates.id, issues.stateId))
        .where(eq(issues.id, issueId)).limit(1)
      if (!row) {
        return undefined
      }
      const { deletedAt, ...rest } = row
      return { ...rest, deleted: deletedAt !== null }
    },

    async pendingIssues(limit) {
      const rows = await db.select({ issueId: r.issueId }).from(r)
        .where(and(eq(r.state, 'pending'), isNotNull(r.requestedAt)))
        .orderBy(asc(r.requestedAt)).limit(limit)
      return rows.map(row => row.issueId)
    },

    async teamVerdicts(teamId) {
      const rows = await db.select({ issueId: r.issueId, verdict: r.verdict }).from(r)
        .innerJoin(issues, eq(issues.id, r.issueId))
        .where(and(eq(issues.teamId, teamId), isNull(issues.deletedAt), isNotNull(r.verdict)))
      return Object.fromEntries(rows.map(row => [row.issueId, row.verdict!]))
    },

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
