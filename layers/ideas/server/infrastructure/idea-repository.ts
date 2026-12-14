import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { workspaces } from '../../../workspace/server/db/schema'
import { documents, documentRevisions } from '../../../docs/server/db/schema'
import { agentSessionActivities, agentSessions } from '../../../agents/server/db/schema'
import { likePattern } from '../../../docs/shared/domain'
import { ideaProposals, ideaReferences, ideas } from '../db/schema'
import type { IdeaDetail, IdeaFilter, IdeaProposal, IdeaSummary } from '../../shared/domain'
import type { AppliedItem, ProposalPayload, StoredApplied } from '../../shared/proposals'
import type { IdeaRepository } from '../domain/ports'

const isUniqueViolation = (error: unknown) =>
  error instanceof Error && /UNIQUE constraint failed/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`)

const summaryColumns = {
  id: ideas.id,
  title: ideas.title,
  state: ideas.state,
  evaluationNote: ideas.evaluationNote,
  answer: ideas.answer,
  archivedReason: ideas.archivedReason,
  round: ideas.round,
  createdAt: ideas.createdAt,
  updatedAt: ideas.updatedAt,
  creatorId: users.id,
  creatorName: users.name
}

type SummaryRow = Omit<IdeaSummary, 'createdBy' | 'createdAt' | 'updatedAt'> & {
  createdAt: Date
  updatedAt: Date
  creatorId: string | null
  creatorName: string | null
}

const toSummary = ({ creatorId, creatorName, createdAt, updatedAt, ...row }: SummaryRow): IdeaSummary => ({
  ...row,
  createdBy: creatorId === null || creatorName === null ? null : { id: creatorId, name: creatorName },
  createdAt: createdAt.getTime(),
  updatedAt: updatedAt.getTime()
})

const parseJson = (value: string | null): unknown => value === null ? null : JSON.parse(value)

const parseApplied = (value: string | null): StoredApplied | null => parseJson(value) as StoredApplied | null
const storedApplied = (items: readonly AppliedItem[], edited: boolean) => JSON.stringify({ edited, items: [...items] } satisfies StoredApplied)

function matching(workspaceId: string, { state, q }: IdeaFilter): SQL | undefined {
  const pattern = q === undefined || q.trim() === '' ? null : likePattern(q.trim())
  return and(
    eq(ideas.workspaceId, workspaceId),
    state === undefined ? undefined : eq(ideas.state, state),
    pattern === null
      ? undefined
      : sql`(${ideas.title} LIKE ${pattern} ESCAPE '\\' OR ${ideas.note} LIKE ${pattern} ESCAPE '\\' OR EXISTS (
          SELECT 1 FROM ${ideaReferences} r WHERE r.idea_id = ${ideas.id}
            AND (r.url LIKE ${pattern} ESCAPE '\\' OR r.title LIKE ${pattern} ESCAPE '\\')))`
  )
}

export function createIdeaRepository(db: Db): IdeaRepository {
  const summaries = () => db.select(summaryColumns).from(ideas).leftJoin(users, eq(users.id, ideas.createdBy))

  return {
    async findByClientKey(workspaceId, clientKey) {
      const [row] = await db.select({ id: ideas.id }).from(ideas)
        .where(and(eq(ideas.workspaceId, workspaceId), eq(ideas.clientKey, clientKey))).limit(1)
      return row?.id
    },

    async capture(idea, references, limit) {
      // One batch (one transaction): the limit guard and the insert are one statement, so
      // concurrent captures can't go over it; the capture row and the references go in only
      // with their idea. The guard counts captures, which outlive deleted ideas (D6).
      try {
        const [inserted] = await db.batch([
          db.run(sql`INSERT INTO ideas (id, workspace_id, created_by, client_key, title, note, state, retry_at, round, created_at, updated_at)
            SELECT ${idea.id}, ${idea.workspaceId}, ${idea.createdBy}, ${idea.clientKey}, ${idea.title}, ${idea.note}, 'new', ${idea.retryAt}, 0, ${idea.at}, ${idea.at}
            WHERE (SELECT count(*) FROM idea_captures WHERE workspace_id = ${idea.workspaceId} AND created_at > ${limit.since}) < ${limit.max}`),
          db.run(sql`INSERT INTO idea_captures (id, workspace_id, created_at)
            SELECT ${crypto.randomUUID()}, ${idea.workspaceId}, ${idea.at}
            WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ${idea.id})`),
          ...references.map((ref, position) => db.run(sql`INSERT INTO idea_references (id, idea_id, url, kind, title, timestamp_seconds, position)
            SELECT ${crypto.randomUUID()}, ${idea.id}, ${ref.url}, ${ref.kind}, ${ref.title}, ${ref.timestampSeconds}, ${position}
            WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ${idea.id})`))
        ])
        return inserted.rowsAffected === 1 ? 'created' : 'limit'
      } catch (error) {
        if (isUniqueViolation(error)) {
          return 'duplicate'
        }
        throw error
      }
    },

    async oldestCaptureSince(workspaceId, since) {
      const [row] = await db.all<{ at: number | null }>(sql`SELECT min(created_at) AS at FROM idea_captures WHERE workspace_id = ${workspaceId} AND created_at > ${since}`)
      return row?.at ?? undefined
    },

    async list(workspaceId, filter, limit) {
      const rows = await summaries().where(matching(workspaceId, filter)).orderBy(desc(ideas.createdAt), desc(sql`${ideas}.rowid`)).limit(limit)
      return rows.map(toSummary)
    },

    async find(workspaceId, id) {
      const [row] = await db.select({ ...summaryColumns, note: ideas.note, researchDocId: ideas.researchDocId })
        .from(ideas)
        .leftJoin(users, eq(users.id, ideas.createdBy))
        .where(and(eq(ideas.workspaceId, workspaceId), eq(ideas.id, id)))
        .limit(1)
      if (!row) {
        return undefined
      }
      const { note, researchDocId, ...summary } = row
      const [references, proposals, [session], [researchDoc]] = await Promise.all([
        db.select({ id: ideaReferences.id, url: ideaReferences.url, kind: ideaReferences.kind, title: ideaReferences.title, timestampSeconds: ideaReferences.timestampSeconds })
          .from(ideaReferences).where(eq(ideaReferences.ideaId, id)).orderBy(asc(ideaReferences.position)),
        db.select().from(ideaProposals).where(eq(ideaProposals.ideaId, id)).orderBy(desc(ideaProposals.round), asc(ideaProposals.createdAt), asc(sql`${ideaProposals}.rowid`)),
        db.select({ id: agentSessions.id, state: agentSessions.state, costUsd: agentSessions.costUsd }).from(agentSessions)
          .where(eq(agentSessions.targetIdeaId, id)).orderBy(desc(agentSessions.createdAt), desc(sql`${agentSessions}.rowid`)).limit(1),
        researchDocId === null
          ? Promise.resolve([])
          : db.select({ id: documents.id, title: documents.title }).from(documents).where(eq(documents.id, researchDocId)).limit(1)
      ])
      let question: string | null = null
      if (session?.state === 'awaitingInput') {
        const [asked] = await db.select({ body: agentSessionActivities.body }).from(agentSessionActivities)
          .where(and(eq(agentSessionActivities.sessionId, session.id), eq(agentSessionActivities.kind, 'elicitation')))
          .orderBy(desc(agentSessionActivities.createdAt), desc(sql`${agentSessionActivities}.rowid`)).limit(1)
        question = asked?.body ?? null
      }
      const detail: IdeaDetail = {
        ...toSummary(summary),
        note,
        references,
        proposals: proposals.map((p): IdeaProposal => ({
          id: p.id,
          round: p.round,
          kind: p.kind,
          state: p.state,
          why: p.why,
          changes: parseJson(p.changes) as string[],
          axes: parseJson(p.axes) as IdeaProposal['axes'],
          payload: parseJson(p.payload) as IdeaProposal['payload'],
          applied: parseApplied(p.applied)?.items ?? null,
          applyError: p.applyError,
          rejectReason: p.rejectReason,
          decidedAt: p.decidedAt,
          createdAt: p.createdAt.getTime(),
          revisedAt: p.revisedAt
        })),
        evaluation: session === undefined ? null : { sessionId: session.id, state: session.state, costUsd: session.costUsd, question },
        researchDoc: researchDoc ?? null
      }
      return detail
    },

    async capturer(workspaceId, id) {
      const [row] = await db.select({ createdBy: ideas.createdBy }).from(ideas)
        .where(and(eq(ideas.workspaceId, workspaceId), eq(ideas.id, id))).limit(1)
      return row
    },

    async delete(id) {
      // No foreign keys point from agents or docs to ideas (D2), so their links are nulled here.
      const [, , deleted] = await db.batch([
        db.update(agentSessions).set({ targetIdeaId: null }).where(eq(agentSessions.targetIdeaId, id)),
        db.update(documentRevisions).set({ ideaId: null }).where(eq(documentRevisions.ideaId, id)),
        db.delete(ideas).where(eq(ideas.id, id))
      ])
      return deleted.rowsAffected === 1
    },

    async startInfo(id) {
      const [row] = await db.select({
        id: ideas.id,
        workspaceId: ideas.workspaceId,
        workspaceSlug: workspaces.slug,
        title: ideas.title,
        state: ideas.state,
        round: ideas.round,
        forcedProjectId: ideas.forcedProjectId,
        createdBy: ideas.createdBy,
        updatedAt: ideas.updatedAt
      }).from(ideas).innerJoin(workspaces, eq(workspaces.id, ideas.workspaceId)).where(eq(ideas.id, id)).limit(1)
      return row && { ...row, updatedAt: row.updatedAt.getTime() }
    },

    async claim(id, at) {
      const [row] = await db.update(ideas)
        .set({ state: 'evaluating', round: sql`${ideas.round} + 1`, evaluationNote: null, retryAt: null, updatedAt: new Date(at) })
        .where(and(eq(ideas.id, id), eq(ideas.state, 'new')))
        .returning({ round: ideas.round, forcedProjectId: ideas.forcedProjectId })
      return row
    },

    async transition(id, from, to, { at, note, retryAt, archivedReason }) {
      const rows = await db.update(ideas)
        .set({
          state: to,
          updatedAt: new Date(at),
          ...note !== undefined && { evaluationNote: note },
          ...retryAt !== undefined && { retryAt },
          ...archivedReason !== undefined && { archivedReason }
        })
        .where(and(eq(ideas.id, id), eq(ideas.state, from)))
        .returning({ id: ideas.id })
      return rows.length === 1
    },

    async setRetryAt(id, retryAt, at) {
      const rows = await db.update(ideas).set({ retryAt, updatedAt: new Date(at) })
        .where(and(eq(ideas.id, id), eq(ideas.state, 'new'))).returning({ id: ideas.id })
      return rows.length === 1
    },

    async clearForcedProject(id) {
      await db.update(ideas).set({ forcedProjectId: null }).where(eq(ideas.id, id))
    },

    async dueForRetry(now, limit) {
      const rows = await db.select({ id: ideas.id }).from(ideas)
        .where(and(eq(ideas.state, 'new'), sql`${ideas.retryAt} IS NOT NULL AND ${ideas.retryAt} <= ${now}`))
        .orderBy(asc(ideas.retryAt), asc(sql`${ideas}.rowid`)).limit(limit)
      return rows.map(row => row.id)
    },

    async staleEvaluating(before, limit) {
      const rows = await db.select({ id: ideas.id }).from(ideas)
        .where(and(eq(ideas.state, 'evaluating'), sql`${ideas.updatedAt} < ${before}`))
        .orderBy(asc(ideas.updatedAt), asc(sql`${ideas}.rowid`)).limit(limit)
      return rows.map(row => row.id)
    },

    async undecidedResolution(limit) {
      const rows = await db.all<{ id: string }>(sql`SELECT i.id AS id FROM ideas i
        WHERE i.state = 'proposed'
          AND EXISTS (SELECT 1 FROM idea_proposals p WHERE p.idea_id = i.id AND p.round = i.round)
          AND NOT EXISTS (SELECT 1 FROM idea_proposals p WHERE p.idea_id = i.id AND p.round = i.round AND p.state = 'pending')
        ORDER BY i.updated_at, i.rowid LIMIT ${limit}`)
      return rows.map(row => row.id)
    },

    async sessionsOf(id) {
      return db.select({ id: agentSessions.id, state: agentSessions.state, runningSince: agentSessions.runningSince, createdAt: agentSessions.createdAt })
        .from(agentSessions).where(and(eq(agentSessions.targetIdeaId, id), eq(agentSessions.kind, 'evaluation')))
        .orderBy(desc(agentSessions.createdAt), desc(sql`${agentSessions}.rowid`))
    },

    async findProposal(ideaId, proposalId) {
      const [row] = await db.select().from(ideaProposals)
        .where(and(eq(ideaProposals.ideaId, ideaId), eq(ideaProposals.id, proposalId))).limit(1)
      return row && {
        id: row.id,
        ideaId: row.ideaId,
        round: row.round,
        kind: row.kind,
        state: row.state,
        payload: parseJson(row.payload) as ProposalPayload,
        applied: parseApplied(row.applied)?.items ?? [],
        edited: parseApplied(row.applied)?.edited ?? false,
        applyError: row.applyError
      }
    },

    async roundProposals(ideaId, round) {
      return db.select({ id: ideaProposals.id, kind: ideaProposals.kind, state: ideaProposals.state }).from(ideaProposals)
        .where(and(eq(ideaProposals.ideaId, ideaId), eq(ideaProposals.round, round)))
        .orderBy(asc(ideaProposals.createdAt), asc(sql`${ideaProposals}.rowid`))
    },

    async recordProgress(proposalId, { applied, applyError, edited, payload }) {
      await db.update(ideaProposals)
        .set({ applied: storedApplied(applied, edited), applyError, ...payload !== undefined && { payload: JSON.stringify(payload) } })
        .where(and(eq(ideaProposals.id, proposalId), eq(ideaProposals.state, 'pending')))
    },

    async decideProposal(ideaId, proposalId, { state, decidedBy, at, rejectReason, payload, applied, rejectOthers }) {
      // One batch (one transaction). It applies only to a pending proposal of the idea's
      // current round while the idea is `proposed`; an accepted discard rejects the rest of
      // the round only if its own update applied (`changes()` is that update's count).
      const [decided] = await db.batch([
        db.update(ideaProposals)
          .set({
            state,
            decidedBy,
            decidedAt: at,
            rejectReason: rejectReason ?? null,
            applyError: null,
            ...payload !== undefined && { payload: JSON.stringify(payload) },
            ...applied !== undefined && { applied: storedApplied(applied, state === 'edited') }
          })
          .where(and(
            eq(ideaProposals.id, proposalId),
            eq(ideaProposals.ideaId, ideaId),
            eq(ideaProposals.state, 'pending'),
            sql`${ideaProposals.round} = (SELECT round FROM ideas WHERE id = ${ideaId} AND state = 'proposed')`
          )),
        ...rejectOthers === undefined
          ? []
          : [db.run(sql`UPDATE idea_proposals SET state = 'rejected', decided_by = ${decidedBy}, decided_at = ${at}, reject_reason = ${rejectOthers}
              WHERE idea_id = ${ideaId} AND state = 'pending' AND id != ${proposalId}
                AND round = (SELECT round FROM ideas WHERE id = ${ideaId}) AND changes() = 1`)]
      ])
      return decided.rowsAffected === 1
    },

    async submitProposals(ideaId, { sessionId, answer, researchDocId, proposals, at }) {
      // One batch (one transaction): the idea moves only while `evaluating`, and the proposals
      // go in only if it did (`changes()` is that update's count until a proposal is inserted).
      const [moved] = await db.batch([
        db.run(sql`UPDATE ideas SET state = 'proposed', answer = ${answer}, research_doc_id = ${researchDocId}, updated_at = ${at}
          WHERE id = ${ideaId} AND state = 'evaluating'`),
        ...proposals.map(p => db.run(sql`INSERT INTO idea_proposals (id, idea_id, round, session_id, kind, state, why, changes, axes, payload, created_at)
          SELECT ${p.id}, ${ideaId}, (SELECT round FROM ideas WHERE id = ${ideaId}), ${sessionId}, ${p.kind}, 'pending', ${p.why},
            ${JSON.stringify(p.changes)}, ${JSON.stringify(p.axes)}, ${JSON.stringify(p.payload)}, ${at}
          WHERE changes() = 1`))
      ])
      return moved.rowsAffected === 1
    }
  }
}
