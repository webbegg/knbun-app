import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { issues } from '#layers/issues/server/db/schema'
import { teams } from '#layers/workspace/server/db/schema'
import { STALE_IDLE_MS, STALE_PENDING_MS } from '../../shared/sessions'
import type { ActivityKind, SessionActivity } from '../../shared/sessions'
import { agentSessionActivities, agentSessionArtifacts, agentSessions } from '../db/schema'
import type { SessionRecord, SessionRepository } from '../domain/ports'

const FINAL = sql`('complete', 'error', 'stale')`

interface ActivityRow { id: string, kind: ActivityKind, body: string, createdAt: number, authorId: string | null, authorName: string | null }

const toActivity = ({ authorId, authorName, ...row }: ActivityRow): SessionActivity => ({
  ...row,
  author: authorId ? { id: authorId, name: authorName ?? 'Former member' } : null
})

export function createSessionRepository(db: Db): SessionRepository {
  const creators = alias(users, 'creators')
  const agents = alias(users, 'agents')
  const authors = alias(users, 'authors')
  const s = agentSessions

  const select = () => db
    .select({
      id: s.id,
      workspaceId: s.workspaceId,
      agentId: s.agentId,
      agentName: agents.name,
      createdById: s.createdBy,
      createdByName: creators.name,
      targetKind: s.targetKind,
      targetLabel: s.targetLabel,
      targetIssueId: s.targetIssueId,
      targetIdeaId: s.targetIdeaId,
      issue: sql<string | null>`CASE WHEN ${issues.id} IS NULL THEN NULL ELSE ${teams.key} || '-' || ${issues.number} END`,
      teamId: s.teamId,
      projectId: s.projectId,
      tool: s.tool,
      kind: s.kind,
      state: s.state,
      summary: s.summary,
      outcome: s.outcome,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      lastCallAt: s.lastCallAt,
      expiresAt: s.expiresAt,
      completedAt: s.completedAt,
      sdkSessionId: s.sdkSessionId,
      sdkCostUsd: s.sdkCostUsd,
      model: s.model,
      runningSince: s.runningSince,
      costUsd: s.costUsd,
      turns: s.turns,
      runMs: s.runMs,
      activityCount: sql<number>`(SELECT count(*) FROM agent_session_activities a WHERE a.session_id = ${s.id})`,
      artifactCount: sql<number>`(SELECT count(*) FROM agent_session_artifacts a WHERE a.session_id = ${s.id})`,
      lastActivity: sql<string | null>`(SELECT json_object('id', a.id, 'kind', a.kind, 'body', a.body, 'createdAt', a.created_at, 'authorId', a.author_id, 'authorName', u.name)
        FROM agent_session_activities a LEFT JOIN users u ON u.id = a.author_id
        WHERE a.session_id = ${s.id} ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1)`
    })
    .from(s)
    .innerJoin(agents, eq(agents.id, s.agentId))
    .leftJoin(creators, eq(creators.id, s.createdBy))
    .leftJoin(issues, eq(issues.id, s.targetIssueId))
    .leftJoin(teams, eq(teams.id, issues.teamId))

  type Row = Awaited<ReturnType<ReturnType<typeof select>['execute']>>[number]
  const toRecord = ({ agentId, agentName, createdById, createdByName, lastActivity, ...row }: Row): SessionRecord => ({
    ...row,
    agent: { id: agentId, name: agentName },
    createdBy: createdById ? { id: createdById, name: createdByName ?? 'Former member' } : null,
    activityCount: Number(row.activityCount),
    artifactCount: Number(row.artifactCount),
    lastActivity: lastActivity ? toActivity(JSON.parse(lastActivity) as ActivityRow) : null
  })

  return {
    async create(session, max, now) {
      // Open as of `now`: not final, and neither idle past its stale window nor expired. A
      // server session (tool knbun) never goes stale by the clock, so only its state counts.
      // Evaluation sessions (M4 S1) do not count: ideas awaiting a decision bound them, and
      // captures are rate-limited (M4 D6).
      const result = await db.run(sql`INSERT INTO agent_sessions
        (id, workspace_id, agent_id, created_by, target_kind, target_label, target_issue_id, target_idea_id, team_id, project_id, tool, kind, model, state, created_at, updated_at, last_call_at, expires_at)
        SELECT ${session.id}, ${session.workspaceId}, ${session.agentId}, ${session.createdBy}, ${session.targetKind}, ${session.targetLabel},
          ${session.targetIssueId}, ${session.targetIdeaId ?? null}, ${session.teamId}, ${session.projectId}, ${session.tool}, ${session.kind ?? 'external'}, ${session.model ?? null}, 'pending',
          ${session.createdAt}, ${session.createdAt}, ${session.createdAt}, ${session.expiresAt}
        WHERE ${session.kind === 'evaluation' ? 1 : 0} = 1 OR (SELECT count(*) FROM agent_sessions
          WHERE workspace_id = ${session.workspaceId} AND state NOT IN ${FINAL} AND kind <> 'evaluation'
            AND (tool = 'knbun' OR (expires_at > ${now}
              AND last_call_at > ${now} - CASE WHEN state = 'pending' THEN ${STALE_PENDING_MS} ELSE ${STALE_IDLE_MS} END))) < ${max}`)
      return result.rowsAffected === 1
    },

    async find(id) {
      const [row] = await select().where(eq(s.id, id)).limit(1)
      return row && toRecord(row)
    },

    async listInWorkspace(workspaceId, { projectId }) {
      const rows = await select()
        .where(projectId === undefined ? eq(s.workspaceId, workspaceId) : and(eq(s.workspaceId, workspaceId), eq(s.projectId, projectId)))
        // Newest activity first (a session without one by when it was opened): no state change
        // or plain call moves a session, so the order is stable between two reads.
        .orderBy(desc(sql`COALESCE((SELECT max(a.created_at) FROM agent_session_activities a WHERE a.session_id = ${s.id}), ${s.createdAt})`), desc(s.createdAt), desc(s.id))
      return rows.map(toRecord)
    },

    async transition(id, from, { state, at, summary, outcome, completed }) {
      const rows = await db.update(s)
        .set({
          state,
          updatedAt: at,
          ...summary !== undefined && { summary },
          ...outcome !== undefined && { outcome },
          ...completed && { completedAt: at },
          // A call that starts a session is a call.
          ...from === 'pending' && state === 'active' && { lastCallAt: at }
        })
        .where(and(eq(s.id, id), eq(s.state, from)))
        .returning({ id: s.id })
      return rows.length === 1
    },

    async touch(id, at) {
      await db.run(sql`UPDATE agent_sessions SET last_call_at = ${at} WHERE id = ${id} AND state NOT IN ${FINAL}`)
    },

    async addActivity(id, from, to, activity, max) {
      // batch() is one implicit transaction; the update applies only if the insert did.
      const [inserted] = await db.batch([
        db.run(sql`INSERT INTO agent_session_activities (id, session_id, kind, body, author_id, created_at)
          SELECT ${activity.id}, ${id}, ${activity.kind satisfies ActivityKind}, ${activity.body}, ${activity.authorId ?? null}, ${activity.createdAt}
          WHERE (SELECT state FROM agent_sessions WHERE id = ${id}) = ${from}
            AND (SELECT count(*) FROM agent_session_activities WHERE session_id = ${id}) < ${max}`),
        db.run(sql`UPDATE agent_sessions SET state = ${to}, last_call_at = ${activity.createdAt}, updated_at = ${activity.createdAt}
          WHERE id = ${id} AND changes() = 1`)
      ])
      if (inserted.rowsAffected === 1) {
        return 'added'
      }
      const [row] = await db.select({ state: s.state }).from(s).where(eq(s.id, id))
      return row?.state === from ? 'full' : 'moved'
    },

    async removeActivity(id, activityId) {
      await db.delete(agentSessionActivities).where(and(eq(agentSessionActivities.id, activityId), eq(agentSessionActivities.sessionId, id)))
    },

    async addArtifact(id, artifact, max) {
      const result = await db.run(sql`INSERT INTO agent_session_artifacts (id, session_id, kind, url, issue, document_id, title, created_at)
        SELECT ${artifact.id}, ${id}, ${artifact.kind}, ${artifact.url}, ${artifact.issue}, ${artifact.documentId}, ${artifact.title}, ${artifact.createdAt}
        WHERE (SELECT state FROM agent_sessions WHERE id = ${id}) NOT IN ${FINAL}
          AND (SELECT count(*) FROM agent_session_artifacts WHERE session_id = ${id}) < ${max}`)
      if (result.rowsAffected === 1) {
        return 'added'
      }
      const [row] = await db.select({ state: s.state }).from(s).where(eq(s.id, id))
      return row && !['complete', 'error', 'stale'].includes(row.state) ? 'full' : 'closed'
    },

    async activities(id) {
      const a = agentSessionActivities
      const rows = await db.select({ id: a.id, kind: a.kind, body: a.body, createdAt: a.createdAt, authorId: a.authorId, authorName: authors.name })
        .from(a)
        .leftJoin(authors, eq(authors.id, a.authorId))
        .where(eq(a.sessionId, id))
        .orderBy(asc(a.createdAt), asc(sql`${a}.rowid`))
      return rows.map(toActivity)
    },

    async artifacts(id) {
      const a = agentSessionArtifacts
      return db.select({ id: a.id, kind: a.kind, url: a.url, issue: a.issue, documentId: a.documentId, title: a.title, createdAt: a.createdAt })
        .from(a)
        .where(eq(a.sessionId, id))
        .orderBy(asc(a.createdAt), asc(sql`rowid`))
    },

    async firstSessionWithDocument(documentId) {
      const a = agentSessionArtifacts
      const [row] = await db.select({ sessionId: a.sessionId }).from(a)
        .where(eq(a.documentId, documentId))
        .orderBy(asc(a.createdAt), asc(sql`rowid`))
        .limit(1)
      return row?.sessionId
    },

    async claimRun(id, at) {
      const result = await db.run(sql`UPDATE agent_sessions SET running_since = ${at}, updated_at = ${at}
        WHERE id = ${id} AND running_since IS NULL AND state NOT IN ${FINAL}`)
      return result.rowsAffected === 1
    },

    async finishRun(id, run) {
      await db.run(sql`UPDATE agent_sessions SET running_since = NULL, updated_at = ${run.at},
        cost_usd = cost_usd + ${run.costUsd}, turns = turns + ${run.turns}, run_ms = run_ms + ${run.runMs},
        sdk_cost_usd = COALESCE(${run.sdkCostUsd ?? null}, sdk_cost_usd)
        WHERE id = ${id}`)
    },

    async setSdkSessionId(id, sdkSessionId) {
      await db.update(s).set({ sdkSessionId }).where(eq(s.id, id))
    },

    async appendRunActivity(id, activity, max) {
      const inserted = await db.run(sql`INSERT INTO agent_session_activities (id, session_id, kind, body, author_id, created_at)
        SELECT ${activity.id}, ${id}, ${activity.kind}, ${activity.body}, ${activity.authorId ?? null}, ${activity.createdAt}
        WHERE (SELECT state FROM agent_sessions WHERE id = ${id}) NOT IN ${FINAL}
          AND (SELECT count(*) FROM agent_session_activities WHERE session_id = ${id}) < ${max}`)
      if (inserted.rowsAffected === 1) {
        await db.run(sql`UPDATE agent_sessions SET updated_at = ${activity.createdAt} WHERE id = ${id}`)
        return 'added'
      }
      const [row] = await db.select({ state: s.state }).from(s).where(eq(s.id, id))
      return row && !['complete', 'error', 'stale'].includes(row.state) ? 'full' : 'final'
    },

    async forceActivity(id, activity) {
      await db.insert(agentSessionActivities).values({ ...activity, authorId: activity.authorId ?? null, sessionId: id })
    },

    async listRunning(before) {
      return (await select().where(and(isNotNull(s.runningSince), lt(s.runningSince, before)))).map(toRecord)
    },

    async conversation(id, limit) {
      const a = agentSessionActivities
      const rows = await db.select({ id: a.id, kind: a.kind, body: a.body, createdAt: a.createdAt, authorId: a.authorId, authorName: authors.name })
        .from(a)
        .leftJoin(authors, eq(authors.id, a.authorId))
        .where(and(eq(a.sessionId, id), inArray(a.kind, ['prompt', 'response'])))
        .orderBy(desc(a.createdAt), desc(sql`${a}.rowid`))
        .limit(limit)
      return rows.reverse().map(toActivity)
    }
  }
}
