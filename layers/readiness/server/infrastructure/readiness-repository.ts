import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { issues } from '#layers/issues/server/db/schema'
import { teams, workflowStates } from '#layers/workspace/server/db/schema'
import { documents } from '#layers/docs/server/db/schema'
import type { Db } from '#layers/core/server/db/client'
import type { ReadinessScores } from '../../shared/readiness'
import type { DescriptionProposalRecord, ReadinessRecord, ReadinessRepository } from '../domain/ports'
import { issueDescriptionProposals, issueReadiness, issueTriageSuggestions } from '../db/schema'

const parseScores = (value: string | null): ReadinessScores | null => value === null ? null : JSON.parse(value) as ReadinessScores

export function createReadinessRepository(db: Db): ReadinessRepository {
  const r = issueReadiness
  const p = issueDescriptionProposals
  const proposals = (where: ReturnType<typeof and>) => db.select({
    id: p.id, issueId: p.issueId, sessionId: p.sessionId, docId: documents.id, docTitle: documents.title, baseDescription: p.baseDescription,
    description: p.description, why: p.why, state: p.state, rejectReason: p.rejectReason, decidedBy: p.decidedBy, decidedAt: p.decidedAt, createdAt: p.createdAt
  }).from(p).leftJoin(documents, eq(documents.id, p.researchDocId)).where(where).limit(1)
    .then(([row]) => {
      if (!row) {
        return undefined
      }
      const { docId, docTitle, createdAt, ...rest } = row
      return { ...rest, researchDoc: docId === null ? null : { id: docId, title: docTitle! }, createdAt: createdAt.getTime() } satisfies DescriptionProposalRecord
    })
  const s = issueTriageSuggestions
  const suggestion = ({ value, createdAt, decidedBy: _by, decidedAt: _at, ...row }: typeof s.$inferSelect) =>
    ({ ...row, value: JSON.parse(value) as unknown, createdAt: createdAt.getTime() })
  return {
    async addSuggestions(issueId, suggestions) {
      if (suggestions.length === 0) {
        return
      }
      await db.insert(s).values(suggestions.map(({ id, field, value, reason, at }) => ({ id, issueId, field, value: JSON.stringify(value), reason, createdAt: new Date(at) })))
    },

    async pendingSuggestions(issueId) {
      const rows = await db.select().from(s).where(and(eq(s.issueId, issueId), eq(s.state, 'pending'))).orderBy(asc(s.createdAt), asc(sql`rowid`))
      return rows.map(suggestion)
    },

    async findSuggestion(issueId, id) {
      const [row] = await db.select().from(s).where(and(eq(s.issueId, issueId), eq(s.id, id))).limit(1)
      return row && suggestion(row)
    },

    async decideSuggestion(id, { state, decidedBy, at }) {
      const rows = await db.update(s).set({ state, decidedBy, decidedAt: at }).where(and(eq(s.id, id), eq(s.state, 'pending'))).returning({ id: s.id })
      return rows.length === 1
    },

    pendingProposal: issueId => proposals(and(eq(p.issueId, issueId), eq(p.state, 'pending'))),

    findProposal: (issueId, id) => proposals(and(eq(p.issueId, issueId), eq(p.id, id))),

    async replacePendingProposal(issueId, { id, sessionId, researchDocId, baseDescription, description, why, at }) {
      await db.batch([
        db.delete(p).where(and(eq(p.issueId, issueId), eq(p.state, 'pending'))),
        db.insert(p).values({ id, issueId, sessionId, researchDocId, baseDescription, description, why, createdAt: new Date(at) })
      ])
    },

    async decideProposal(id, { state, decidedBy, at, rejectReason = null }) {
      const rows = await db.update(p).set({ state, decidedBy, decidedAt: at, rejectReason })
        .where(and(eq(p.id, id), eq(p.state, 'pending'))).returning({ id: p.id })
      return rows.length === 1
    },

    async issueForScoring(issueId) {
      const [row] = await db.select({
        issueId: issues.id, workspaceId: teams.workspaceId, teamId: teams.id, teamKey: teams.key, number: issues.number,
        title: issues.title, description: issues.description, stateType: workflowStates.type, deletedAt: issues.deletedAt, updatedAt: issues.updatedAt
      }).from(issues)
        .innerJoin(teams, eq(teams.id, issues.teamId))
        .innerJoin(workflowStates, eq(workflowStates.id, issues.stateId))
        .where(eq(issues.id, issueId)).limit(1)
      if (!row) {
        return undefined
      }
      const { deletedAt, updatedAt, ...rest } = row
      return { ...rest, deleted: deletedAt !== null, updatedAt: updatedAt.getTime() }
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

    async cancelPending(issueId) {
      await db.batch([
        db.delete(r).where(and(eq(r.issueId, issueId), eq(r.state, 'pending'), isNull(r.scores))),
        db.update(r).set({ state: 'scored', requestedAt: null }).where(and(eq(r.issueId, issueId), eq(r.state, 'pending')))
      ])
    },

    async markPending(issueId, at) {
      const values = { state: 'pending' as const, requestedAt: at, updatedAt: new Date(at) }
      await db.insert(r).values({ issueId, ...values }).onConflictDoUpdate({ target: r.issueId, set: values })
    }
  }
}
