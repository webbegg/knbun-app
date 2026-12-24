import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { Column, SQL } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { teamMembers, teams, workflowStates } from '../../../workspace/server/db/schema'
import { issues } from '../../../issues/server/db/schema'
import { documents } from '../../../docs/server/db/schema'
import { ideas } from '../../../ideas/server/db/schema'
import type { RefKind } from '../../shared/card'
import type { RefSearchHit, RefTarget, ResolvedRef } from '../../shared/refs'
import type { RefRepository } from '../domain/ports'

/** `query` for a SQL `LIKE … ESCAPE '\'` that matches it anywhere, `%` and `_` literally. */
const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, char => `\\${char}`)}%`
const like = (column: Column, query: string) => sql`${column} LIKE ${likePattern(query)} ESCAPE '\\'`

/** "ENG-12" as a team key and a number. */
const IDENTIFIER = /^\s*([a-z][a-z0-9]*)-(\d{1,9})\s*$/i

interface Found { id: string, label: string, detail: string }

/**
 * At most `limit` items over the lists, kept in list order: every list first gets its share of
 * an even split, then what is left goes to the lists in order. So many matching issues never
 * hide every document and idea (review R3-002).
 */
export function fairShare<T>(lists: ReadonlyArray<ReadonlyArray<T>>, limit: number): T[][] {
  const share = Math.floor(limit / lists.length)
  const taken = lists.map(list => Math.min(list.length, share))
  let left = limit - taken.reduce((a, b) => a + b, 0)
  for (const [i, list] of lists.entries()) {
    const more = Math.min(list.length - taken[i]!, left)
    taken[i]! += more
    left -= more
  }
  return lists.map((list, i) => list.slice(0, taken[i]))
}

/**
 * What ref cards point at, read straight from the issues, documents and ideas tables (phase 2
 * D3). Issues are seen only through the viewer's teams (D16); documents and ideas by every member.
 */
export function createRefRepository(db: Db): RefRepository {
  /** The issues of the workspace in the viewer's teams, with their identifier and state. */
  const visibleIssues = (workspaceId: string, viewerId: string, ...conditions: Array<SQL | undefined>) =>
    db.select({ id: issues.id, number: issues.number, title: issues.title, key: teams.key, state: workflowStates.name })
      .from(issues)
      .innerJoin(teams, eq(teams.id, issues.teamId))
      .innerJoin(workflowStates, eq(workflowStates.id, issues.stateId))
      .where(and(
        eq(teams.workspaceId, workspaceId),
        sql`${teams.id} IN (SELECT ${teamMembers.teamId} FROM ${teamMembers} WHERE ${teamMembers.userId} = ${viewerId})`,
        ...conditions
      ))
  const issueFound = (row: { id: string, number: number, title: string, key: string, state: string }): Found =>
    ({ id: row.id, label: `${row.key}-${row.number} ${row.title}`, detail: row.state })

  const found = async (workspaceId: string, viewerId: string, kind: RefKind, ids: string[]): Promise<Found[]> => {
    if (ids.length === 0) {
      return []
    }
    switch (kind) {
      case 'issue':
        return (await visibleIssues(workspaceId, viewerId, inArray(issues.id, ids), isNull(issues.deletedAt))).map(issueFound)
      case 'doc':
        return (await db.select({ id: documents.id, title: documents.title, kind: documents.kind }).from(documents)
          .where(and(eq(documents.workspaceId, workspaceId), inArray(documents.id, ids))))
          .map(row => ({ id: row.id, label: row.title, detail: row.kind }))
      case 'idea':
        return (await db.select({ id: ideas.id, title: ideas.title, state: ideas.state }).from(ideas)
          .where(and(eq(ideas.workspaceId, workspaceId), inArray(ideas.id, ids))))
          .map(row => ({ id: row.id, label: row.title, detail: row.state }))
    }
  }

  return {
    async exists(workspaceId, actorId, kind, id) {
      if (id === '') {
        return false
      }
      switch (kind) {
        // Trashed issues count: a ref may point at one, and it shows "Not available" until restored.
        case 'issue':
          return (await visibleIssues(workspaceId, actorId, eq(issues.id, id)).limit(1)).length > 0
        case 'doc':
          return (await db.select({ id: documents.id }).from(documents).where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id))).limit(1)).length > 0
        case 'idea':
          return (await db.select({ id: ideas.id }).from(ideas).where(and(eq(ideas.workspaceId, workspaceId), eq(ideas.id, id))).limit(1)).length > 0
      }
    },

    async resolve(workspaceId, viewerId, targets: ReadonlyArray<RefTarget>) {
      const byKind = new Map<RefKind, Map<string, Found>>()
      for (const kind of ['issue', 'doc', 'idea'] as const) {
        const ids = [...new Set(targets.filter(t => t.kind === kind).map(t => t.targetId))]
        byKind.set(kind, new Map((await found(workspaceId, viewerId, kind, ids)).map(f => [f.id, f])))
      }
      return targets.map((t): ResolvedRef => {
        const hit = byKind.get(t.kind)?.get(t.targetId)
        return hit ? { kind: t.kind, targetId: t.targetId, found: true, label: hit.label, detail: hit.detail } : { kind: t.kind, targetId: t.targetId, found: false }
      })
    },

    async search(workspaceId, viewerId, query, limit) {
      const identifier = IDENTIFIER.exec(query)
      const issueRows = await visibleIssues(
        workspaceId,
        viewerId,
        isNull(issues.deletedAt),
        or(like(issues.title, query), identifier ? and(eq(teams.key, identifier[1]!.toUpperCase()), eq(issues.number, Number(identifier[2]))) : undefined)
      ).orderBy(desc(issues.updatedAt), asc(issues.id)).limit(limit)
      const docRows = await db.select({ id: documents.id, title: documents.title, kind: documents.kind }).from(documents)
        .where(and(eq(documents.workspaceId, workspaceId), like(documents.title, query)))
        .orderBy(desc(documents.updatedAt), asc(documents.id)).limit(limit)
      const ideaRows = await db.select({ id: ideas.id, title: ideas.title, state: ideas.state }).from(ideas)
        .where(and(eq(ideas.workspaceId, workspaceId), like(ideas.title, query)))
        .orderBy(desc(ideas.updatedAt), asc(ideas.id)).limit(limit)
      const kinds: RefSearchHit[][] = [
        issueRows.map(row => ({ kind: 'issue' as const, ...issueFound(row) })),
        docRows.map(row => ({ kind: 'doc' as const, id: row.id, label: row.title, detail: row.kind })),
        ideaRows.map(row => ({ kind: 'idea' as const, id: row.id, label: row.title, detail: row.state }))
      ]
      return fairShare(kinds, limit).flat()
    }
  }
}
