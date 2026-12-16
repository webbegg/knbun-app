import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { workspaces } from '../../../workspace/server/db/schema'
import { documents, documentRevisions } from '../../../docs/server/db/schema'
import { agentSessionActivities, agentSessions } from '../../../agents/server/db/schema'
import { likePattern } from '../../../docs/shared/domain'
import { isFinalSessionState } from '../../../agents/shared/sessions'
import { ideaProposalMessages, ideaProposals, ideaReferences, ideaResurfacings, ideaSuggestions, ideas } from '../db/schema'
import type { IdeaDetail, IdeaFilter, IdeaProposal, IdeaSuggestion, IdeaSummary, ProposalMessage } from '../../shared/domain'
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

/** A stored id list; anything that is not an array of strings reads as none (chosen again). */
const parseIds = (value: string | null): string[] | null => {
  const parsed = parseJson(value)
  return Array.isArray(parsed) && parsed.every(id => typeof id === 'string') ? parsed : null
}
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
      const [row] = await db.select({ ...summaryColumns, note: ideas.note, researchDocId: ideas.researchDocId, replyingProposalId: ideas.replyingProposalId })
        .from(ideas)
        .leftJoin(users, eq(users.id, ideas.createdBy))
        .where(and(eq(ideas.workspaceId, workspaceId), eq(ideas.id, id)))
        .limit(1)
      if (!row) {
        return undefined
      }
      const { note, researchDocId, replyingProposalId, ...summary } = row
      const [references, proposals, thread, [session], [researchDoc]] = await Promise.all([
        db.select({ id: ideaReferences.id, url: ideaReferences.url, kind: ideaReferences.kind, title: ideaReferences.title, timestampSeconds: ideaReferences.timestampSeconds })
          .from(ideaReferences).where(eq(ideaReferences.ideaId, id)).orderBy(asc(ideaReferences.position)),
        db.select().from(ideaProposals).where(eq(ideaProposals.ideaId, id)).orderBy(desc(ideaProposals.round), asc(ideaProposals.createdAt), asc(sql`${ideaProposals}.rowid`)),
        db.select({
          id: ideaProposalMessages.id, proposalId: ideaProposalMessages.proposalId, authorKind: ideaProposalMessages.authorKind, body: ideaProposalMessages.body,
          createdAt: ideaProposalMessages.createdAt, authorId: users.id, authorName: users.name
        }).from(ideaProposalMessages)
          .innerJoin(ideaProposals, eq(ideaProposals.id, ideaProposalMessages.proposalId))
          .leftJoin(users, eq(users.id, ideaProposalMessages.authorId))
          .where(eq(ideaProposals.ideaId, id))
          .orderBy(asc(ideaProposalMessages.createdAt), asc(sql`${ideaProposalMessages}.rowid`)),
        db.select({ id: agentSessions.id, state: agentSessions.state, costUsd: agentSessions.costUsd, runningSince: agentSessions.runningSince }).from(agentSessions)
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
      const messagesOf = new Map<string, ProposalMessage[]>()
      for (const m of thread) {
        const list = messagesOf.get(m.proposalId) ?? []
        list.push({ id: m.id, authorKind: m.authorKind, author: m.authorId === null || m.authorName === null ? null : { id: m.authorId, name: m.authorName }, body: m.body, createdAt: m.createdAt })
        messagesOf.set(m.proposalId, list)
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
          revisedAt: p.revisedAt,
          previous: parseJson(p.previous) as IdeaProposal['previous'],
          aside: p.aside,
          asideDraft: parseJson(p.asideDraft) as IdeaProposal['asideDraft'],
          messages: messagesOf.get(p.id) ?? []
        })),
        evaluation: session === undefined ? null : { sessionId: session.id, state: session.state, costUsd: session.costUsd, question },
        // A marker with no run behind it is stale (decisions clear it): never shown as a reply in progress.
        replyingProposalId: session !== undefined && !isFinalSessionState(session.state) && session.runningSince !== null ? replyingProposalId : null,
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
        updatedAt: ideas.updatedAt,
        replyingProposalId: ideas.replyingProposalId,
        candidateProjectIds: ideas.candidateProjectIds
      }).from(ideas).innerJoin(workspaces, eq(workspaces.id, ideas.workspaceId)).where(eq(ideas.id, id)).limit(1)
      return row && { ...row, updatedAt: row.updatedAt.getTime(), candidateProjectIds: parseIds(row.candidateProjectIds) }
    },

    async claim(id, at) {
      const [row] = await db.update(ideas)
        .set({ state: 'evaluating', round: sql`${ideas.round} + 1`, evaluationNote: null, retryAt: null, updatedAt: new Date(at) })
        .where(and(eq(ideas.id, id), eq(ideas.state, 'new')))
        .returning({ round: ideas.round, forcedProjectId: ideas.forcedProjectId })
      return row
    },

    async transition(id, from, to, { at, note, retryAt, archivedReason, forcedProjectId }) {
      const rows = await db.update(ideas)
        .set({
          state: to,
          updatedAt: new Date(at),
          ...note !== undefined && { evaluationNote: note },
          ...retryAt !== undefined && { retryAt },
          ...archivedReason !== undefined && { archivedReason },
          ...forcedProjectId !== undefined && { forcedProjectId }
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

    async setCandidates(id, projectIds) {
      await db.update(ideas).set({ candidateProjectIds: projectIds === null ? null : JSON.stringify(projectIds) }).where(eq(ideas.id, id))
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

    async recentlyArchived(workspaceId, limit) {
      return db.select({ id: ideas.id, title: ideas.title, answer: ideas.answer, archivedReason: ideas.archivedReason }).from(ideas)
        .where(and(eq(ideas.workspaceId, workspaceId), eq(ideas.state, 'archived')))
        .orderBy(desc(ideas.updatedAt), desc(sql`${ideas}.rowid`)).limit(limit)
    },

    async addSuggestions(workspaceId, projectId, ideaIds, at) {
      const added: string[] = []
      for (const ideaId of ideaIds) {
        // Only an archived idea of the workspace; a pair already stored (dismissed or not) stays as it is.
        const rows = await db.all<{ id: string }>(sql`INSERT INTO idea_suggestions (project_id, idea_id, created_at)
          SELECT ${projectId}, id, ${at} FROM ideas WHERE id = ${ideaId} AND workspace_id = ${workspaceId} AND state = 'archived'
          ON CONFLICT DO NOTHING RETURNING idea_id AS id`)
        added.push(...rows.map(row => row.id))
      }
      return added
    },

    async suggestionsFor(projectId) {
      const rows = await db.select({
        ideaId: ideas.id, title: ideas.title, answer: ideas.answer, archivedReason: ideas.archivedReason, createdAt: ideaSuggestions.createdAt
      }).from(ideaSuggestions).innerJoin(ideas, eq(ideas.id, ideaSuggestions.ideaId))
        .where(and(eq(ideaSuggestions.projectId, projectId), sql`${ideaSuggestions.dismissedAt} IS NULL`, eq(ideas.state, 'archived')))
        .orderBy(desc(ideaSuggestions.createdAt), desc(sql`${ideaSuggestions}.rowid`))
      return rows.map((row): IdeaSuggestion => ({ ...row, createdAt: row.createdAt.getTime() }))
    },

    async hasSuggestion(projectId, ideaId) {
      const [row] = await db.select({ ideaId: ideaSuggestions.ideaId }).from(ideaSuggestions)
        .where(and(eq(ideaSuggestions.projectId, projectId), eq(ideaSuggestions.ideaId, ideaId), sql`${ideaSuggestions.dismissedAt} IS NULL`)).limit(1)
      return row !== undefined
    },

    async claimResurfacing(projectId, at, windowMs) {
      // A project deleted meanwhile fails its foreign key: nothing to resurface for.
      const rows = await db.all<{ id: string }>(sql`INSERT INTO idea_resurfacings (project_id, at)
        SELECT ${projectId}, ${at} WHERE EXISTS (SELECT 1 FROM projects WHERE id = ${projectId})
        ON CONFLICT (project_id) DO UPDATE SET at = excluded.at WHERE idea_resurfacings.at <= ${at - windowMs}
        RETURNING project_id AS id`)
      return rows.length === 1
    },

    async releaseResurfacing(projectId, at) {
      await db.delete(ideaResurfacings).where(and(eq(ideaResurfacings.projectId, projectId), eq(ideaResurfacings.at, at)))
    },

    async dismissSuggestion(projectId, ideaId, at) {
      const rows = await db.update(ideaSuggestions).set({ dismissedAt: at })
        .where(and(eq(ideaSuggestions.projectId, projectId), eq(ideaSuggestions.ideaId, ideaId), sql`${ideaSuggestions.dismissedAt} IS NULL`))
        .returning({ ideaId: ideaSuggestions.ideaId })
      return rows.length === 1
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
        why: row.why,
        changes: parseJson(row.changes) as string[],
        axes: parseJson(row.axes),
        payload: parseJson(row.payload) as ProposalPayload,
        applied: parseApplied(row.applied)?.items ?? [],
        edited: parseApplied(row.applied)?.edited ?? false,
        applyError: row.applyError,
        rejectReason: row.rejectReason,
        aside: row.aside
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

    async startReply(ideaId, proposalId, message) {
      // One batch (one transaction): the marker is set only while the idea is `proposed` with
      // no reply under way, and the message goes in only if it was (`changes()` is that update's count).
      const [marked] = await db.batch([
        db.run(sql`UPDATE ideas SET replying_proposal_id = ${proposalId}, updated_at = ${message.at}
          WHERE id = ${ideaId} AND state = 'proposed' AND replying_proposal_id IS NULL`),
        db.run(sql`INSERT INTO idea_proposal_messages (id, proposal_id, author_kind, author_id, body, created_at)
          SELECT ${message.id}, ${proposalId}, ${message.authorKind}, ${message.authorId}, ${message.body}, ${message.at}
          WHERE changes() = 1`)
      ])
      return marked.rowsAffected === 1
    },

    async cancelReply(ideaId, messageId) {
      await db.batch([
        db.delete(ideaProposalMessages).where(eq(ideaProposalMessages.id, messageId)),
        db.update(ideas).set({ replyingProposalId: null }).where(eq(ideas.id, ideaId))
      ])
    },

    async clearReply(ideaId) {
      await db.update(ideas).set({ replyingProposalId: null }).where(eq(ideas.id, ideaId))
    },

    async clearStaleReply(ideaId, marker) {
      // Compare and clear in one statement: only the marker that was read, and only while no
      // non-final session of the idea runs, so a live run's marker is never wiped (R4-001).
      const cleared = await db.update(ideas).set({ replyingProposalId: null })
        .where(and(
          eq(ideas.id, ideaId),
          eq(ideas.replyingProposalId, marker),
          sql`NOT EXISTS (SELECT 1 FROM agent_sessions WHERE agent_sessions.target_idea_id = ${ideas.id}
            AND agent_sessions.kind = 'evaluation' AND agent_sessions.state NOT IN ('complete', 'error', 'stale') AND agent_sessions.running_since IS NOT NULL)`
        ))
        .returning({ id: ideas.id })
      return cleared.length === 1
    },

    async latestMessage(proposalId) {
      const [row] = await db.select({ authorKind: ideaProposalMessages.authorKind }).from(ideaProposalMessages)
        .where(eq(ideaProposalMessages.proposalId, proposalId))
        .orderBy(desc(ideaProposalMessages.createdAt), desc(sql`${ideaProposalMessages}.rowid`)).limit(1)
      return row
    },

    async addMessage(proposalId, message) {
      await db.insert(ideaProposalMessages).values({ id: message.id, proposalId, authorKind: message.authorKind, authorId: message.authorId, body: message.body, createdAt: message.at })
    },

    async reviseProposal(ideaId, proposalId, { why, changes, axes, payload, at, note }) {
      // One batch (one transaction), only for a pending proposal of the idea's current round
      // while it is `proposed`. The SET expressions read the row as it was, so `previous` is
      // the version being replaced; the note goes in only if the update applied.
      const [revised] = await db.batch([
        db.run(sql`UPDATE idea_proposals SET
            previous = json_object('why', why, 'changes', json(changes), 'axes', json(axes), 'payload', json(payload)),
            why = ${why}, changes = ${JSON.stringify(changes)}, axes = ${JSON.stringify(axes)}, payload = ${JSON.stringify(payload)},
            revised_at = ${at}, aside = 0, aside_draft = NULL
          WHERE id = ${proposalId} AND idea_id = ${ideaId} AND state = 'pending'
            AND round = (SELECT round FROM ideas WHERE id = ${ideaId} AND state = 'proposed')`),
        db.run(sql`INSERT INTO idea_proposal_messages (id, proposal_id, author_kind, author_id, body, created_at)
          SELECT ${note.id}, ${proposalId}, ${note.authorKind}, ${note.authorId}, ${note.body}, ${note.at}
          WHERE changes() = 1`)
      ])
      return revised.rowsAffected === 1
    },

    async settleProposal(ideaId, proposalId, message) {
      const inserted = await db.run(sql`INSERT INTO idea_proposal_messages (id, proposal_id, author_kind, author_id, body, created_at)
        SELECT ${message.id}, ${proposalId}, ${message.authorKind}, ${message.authorId}, ${message.body}, ${message.at}
        WHERE EXISTS (SELECT 1 FROM idea_proposals p JOIN ideas i ON i.id = p.idea_id
          WHERE p.id = ${proposalId} AND p.idea_id = ${ideaId} AND p.state = 'pending' AND p.round = i.round AND i.state = 'proposed')`)
      return inserted.rowsAffected === 1
    },

    async setAside(ideaId, proposalId, aside) {
      const rows = await db.update(ideaProposals)
        .set(aside === false ? { aside: false, asideDraft: null } : { aside: true, asideDraft: aside.draft === null ? null : JSON.stringify(aside.draft) })
        .where(and(
          eq(ideaProposals.id, proposalId),
          eq(ideaProposals.ideaId, ideaId),
          eq(ideaProposals.state, 'pending'),
          sql`${ideaProposals.round} = (SELECT round FROM ideas WHERE id = ${ideaId} AND state = 'proposed')`
        ))
        .returning({ id: ideaProposals.id })
      return rows.length === 1
    },

    async submitProposals(ideaId, { sessionId, answer, researchDocId, proposals, at }) {
      // One batch (one transaction): the idea moves only while `evaluating`, and the proposals
      // go in only if it did (`changes()` is that update's count until a proposal is inserted).
      const [moved] = await db.batch([
        // The forced project (S11's Reopen) has done its job once proposals are in; until then
        // every start of the evaluation, a retry too, keeps it among the candidates.
        db.run(sql`UPDATE ideas SET state = 'proposed', answer = ${answer}, research_doc_id = ${researchDocId}, forced_project_id = NULL, updated_at = ${at}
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
