import { Clock, Effect, Schedule } from 'effect'
import { Conflict, NotFound } from '#layers/core/shared/errors'
import { teamTopic } from '#layers/core/shared/realtime'
import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { listProjects } from '#layers/projects/server/usecases/projects'
import { listLabels } from '#layers/labels/server/usecases/labels'
import { IssueEvents } from '#layers/issues/server/domain/ports'
import type { IssueHookEvent } from '#layers/issues/server/domain/ports'
import { addComment, getIssue, listTeamIssues, updateIssue } from '#layers/issues/server/usecases/issues'
import { PRIORITIES } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import { AGENT_BUSY, DecisionModel } from '#layers/agents/server/usecases/decision-model'
import type { DecisionInput } from '#layers/agents/server/usecases/decision-model'
import { oneLine } from '#layers/agents/shared/briefing'
import type { SuggestionField } from '../../shared/domain'
import type { TriageSuggestionView } from '../../shared/api'
import { Readiness } from '../domain/ports'
import type { TriageSuggestionRecord } from '../domain/ports'
import { ReadinessWork } from '../infrastructure/readiness-work'

/** Triage passes a workspace may make in an hour (M5 S6, D6); more issues get none. */
export const TRIAGE_PER_HOUR = 60
/** How often, and how far apart, a triage question waits for a free agent slot. */
export const TRIAGE_BUSY_RETRIES = 10
const TRIAGE_BUSY_WAIT = '1 second'
/** At most this many open issues of the team go to the model as possible duplicates (D11). */
export const DUPLICATE_CANDIDATES_MAX = 10
const HOUR = 60 * 60 * 1000
const CLOSED_TYPES = new Set(['completed', 'canceled'])

/** The question each field asks; every prompt starts with it. */
export const TRIAGE_QUESTIONS: Record<SuggestionField, string> = {
  project: 'Which project does this issue belong to?',
  priority: 'How urgent is this issue?',
  labels: 'Which labels fit this issue?',
  duplicate: 'Which of these open issues asks for the same work as this one?'
}

const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 2))

/** The team's open issues sharing the most words with the issue's title (D11: search first, the model chooses among few). */
export function duplicateCandidates<T extends Pick<Issue, 'id' | 'title' | 'stateId'>>(issue: Pick<Issue, 'id' | 'title'>, others: readonly T[], closedStates: ReadonlySet<string>): T[] {
  const mine = words(issue.title)
  return others
    .filter(other => other.id !== issue.id && !closedStates.has(other.stateId))
    .map(other => ({ other, shared: [...words(other.title)].filter(word => mine.has(word)).length }))
    .filter(({ shared }) => shared > 0)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, DUPLICATE_CANDIDATES_MAX)
    .map(({ other }) => other)
}

const takeTriage = (work: ReadinessWork['Service'], workspaceId: string, now: number) => {
  const recent = (work.triageWindows.get(workspaceId) ?? []).filter(at => now - at < HOUR)
  if (recent.length >= TRIAGE_PER_HOUR) {
    work.triageWindows.set(workspaceId, recent)
    return false
  }
  work.triageWindows.set(workspaceId, [...recent, now])
  return true
}

const changed = (teamId: string, issue: Pick<Issue, 'identifier'> & { teamKey: string }) => Effect.flatMap(Effect.service(IssueEvents), events =>
  events.publish(teamTopic(teamId), { scope: 'issue', teamKey: issue.teamKey, identifier: issue.identifier }))

/**
 * A new issue's triage pass (M5 S6), in the background, as the person who created it: one
 * decision-model call per field the issue does not have (project, priority, labels) and one for
 * duplicates among the team's open issues that share words with its title. Each pick is stored
 * as a pending suggestion with the model's reason; an abstain stores nothing.
 */
export const triageIssue = Effect.fn('readiness.triage')(function* (event: IssueHookEvent) {
  const issue = yield* Effect.option(getIssue(event.actorId, event.workspaceSlug, event.identifier))
  const readiness = yield* Readiness
  const info = issue._tag === 'Some' ? yield* readiness.issueForScoring(issue.value.id) : undefined
  if (issue._tag === 'None' || !info || info.deleted) {
    return
  }
  const found = issue.value
  if (!takeTriage(yield* ReadinessWork, info.workspaceId, yield* Clock.currentTimeMillis)) {
    return
  }
  const context = `${found.title}\n\n${found.description}`
  // A busy agent (its slots taken by other checks) is waited for, a few times, instead of
  // dropping the question: nothing else would ever ask it again.
  const suggest = (input: DecisionInput) => DecisionModel.suggest(input).pipe(
    Effect.flatMap(result => 'abstained' in result && result.abstained === AGENT_BUSY ? Effect.fail('busy' as const) : Effect.succeed(result)),
    Effect.retry({ times: TRIAGE_BUSY_RETRIES, schedule: Schedule.spaced(TRIAGE_BUSY_WAIT) }),
    Effect.catch(() => Effect.succeed({ abstained: AGENT_BUSY }))
  )
  const ask = (field: SuggestionField, options: DecisionInput['options'], max: number) => options.length === 0
    ? Effect.succeed([] as { id: string, reason: string }[])
    : Effect.map(suggest({ workspaceId: info.workspaceId, question: TRIAGE_QUESTIONS[field], options, context, max }), result => 'picks' in result ? result.picks : [])

  const stored: { field: SuggestionField, value: unknown, reason: string }[] = []
  if (found.projectId === null) {
    const projects = (yield* listProjects(event.actorId, event.workspaceSlug)).filter(p => p.status !== 'completed' && p.status !== 'canceled')
    for (const pick of yield* ask('project', projects.map(p => ({ id: p.id, label: `${oneLine(p.name, 80)} — ${oneLine(p.description, 200) || 'no description'}` })), 1)) {
      stored.push({ field: 'project', value: pick.id, reason: pick.reason })
    }
  }
  if (found.priority === 0) {
    for (const pick of yield* ask('priority', PRIORITIES.filter(p => p.value !== 0).map(p => ({ id: String(p.value), label: p.label })), 1)) {
      stored.push({ field: 'priority', value: Number(pick.id), reason: pick.reason })
    }
  }
  if (found.labelIds.length === 0) {
    const labels = yield* listLabels(event.actorId, event.workspaceSlug)
    for (const pick of yield* ask('labels', labels.map(l => ({ id: l.id, label: oneLine(l.name, 80) })), 3)) {
      stored.push({ field: 'labels', value: [pick.id], reason: pick.reason })
    }
  }
  const team = (yield* getWorkspaceShell(event.actorId, event.workspaceSlug)).teams.find(t => t.key === event.teamKey)
  if (team) {
    const closed = new Set(team.states.filter(s => CLOSED_TYPES.has(s.type)).map(s => s.id))
    const candidates = duplicateCandidates(found, yield* listTeamIssues(event.actorId, event.workspaceSlug, event.teamKey), closed)
    for (const pick of yield* ask('duplicate', candidates.map(c => ({ id: c.id, label: `${c.identifier} ${oneLine(c.title, 150)}` })), 2)) {
      stored.push({ field: 'duplicate', value: pick.id, reason: pick.reason })
    }
  }
  if (stored.length === 0) {
    return
  }
  const at = yield* Clock.currentTimeMillis
  yield* readiness.addSuggestions(found.id, stored.map(s => ({ id: crypto.randomUUID(), ...s, at })))
  yield* changed(info.teamId, { identifier: found.identifier, teamKey: info.teamKey })
})

// What people read and decide.

/**
 * A suggestion as people read it, or null when it no longer applies: its field was set
 * meanwhile, its labels are all on the issue, or its duplicate is gone or closed.
 */
const viewOf = Effect.fn(function* (userId: string, slug: string, issue: Issue, suggestion: TriageSuggestionRecord) {
  const base = { id: suggestion.id, field: suggestion.field, value: suggestion.value, reason: suggestion.reason }
  switch (suggestion.field) {
    case 'project': {
      if (issue.projectId !== null) return null
      const project = (yield* listProjects(userId, slug)).find(p => p.id === suggestion.value)
      return project ? { ...base, label: project.name } : null
    }
    case 'priority': {
      if (issue.priority !== 0) return null
      return { ...base, label: PRIORITIES.find(p => p.value === suggestion.value)?.label ?? String(suggestion.value) }
    }
    case 'labels': {
      const ids = (suggestion.value as string[]).filter(id => !issue.labelIds.includes(id))
      const names = (yield* listLabels(userId, slug)).filter(l => ids.includes(l.id)).map(l => l.name)
      return names.length === 0 ? null : { ...base, label: names.join(', ') }
    }
    case 'duplicate': {
      const target = yield* duplicateTarget(userId, slug, issue, String(suggestion.value))
      return target ? { ...base, label: `${target.identifier} ${target.title}` } : null
    }
  }
})

/** The duplicate a suggestion points at, if it is still open, and the issue itself is too. */
const duplicateTarget = Effect.fn(function* (userId: string, slug: string, issue: Issue, targetId: string) {
  const team = (yield* getWorkspaceShell(userId, slug)).teams.find(t => t.id === issue.teamId)
  if (!team) return undefined
  const closed = new Set(team.states.filter(s => CLOSED_TYPES.has(s.type)).map(s => s.id))
  if (closed.has(issue.stateId)) return undefined
  return (yield* listTeamIssues(userId, slug, team.key)).find(other => other.id === targetId && !closed.has(other.stateId))
})

/** The issue's pending suggestions that still apply; anyone who can see the issue. */
export const listSuggestions = Effect.fn('readiness.suggestions')(function* (userId: string, slug: string, identifier: string) {
  const issue = yield* getIssue(userId, slug, identifier)
  const views: TriageSuggestionView[] = []
  for (const suggestion of yield* (yield* Readiness).pendingSuggestions(issue.id)) {
    const view = yield* viewOf(userId, slug, issue, suggestion)
    if (view) views.push(view)
  }
  return views
})

const requirePendingSuggestion = Effect.fn(function* (userId: string, slug: string, identifier: string, suggestionId: string) {
  const issue = yield* getIssue(userId, slug, identifier)
  const suggestion = yield* (yield* Readiness).findSuggestion(issue.id, suggestionId)
  if (!suggestion) {
    return yield* new NotFound({ message: 'Suggestion not found' })
  }
  if (suggestion.state !== 'pending') {
    return yield* new Conflict({ message: 'This suggestion was already decided', reason: 'SuggestionDecided' })
  }
  return { issue, suggestion }
})

/**
 * Accepts a suggestion (M5 S6, D9): writes the issue through the issues use-cases as the person
 * (so their rights apply): the project, the priority, the labels added to the issue's own, or,
 * for a duplicate, the team's first canceled state and a "Duplicate of <key>" comment.
 */
export const acceptSuggestion = Effect.fn('readiness.acceptSuggestion')(function* (userId: string, slug: string, identifier: string, suggestionId: string) {
  const { issue, suggestion } = yield* requirePendingSuggestion(userId, slug, identifier, suggestionId)
  const view = yield* viewOf(userId, slug, issue, suggestion)
  if (!view) {
    return yield* new Conflict({ message: 'This suggestion no longer applies; reload', reason: 'SuggestionStale' })
  }
  switch (suggestion.field) {
    case 'project':
      yield* updateIssue(userId, slug, issue.identifier, Effect.succeed({ projectId: String(suggestion.value) }))
      break
    case 'priority':
      yield* updateIssue(userId, slug, issue.identifier, Effect.succeed({ priority: suggestion.value as 1 | 2 | 3 | 4 }))
      break
    case 'labels':
      yield* updateIssue(userId, slug, issue.identifier, Effect.succeed({ labelIds: [...new Set([...issue.labelIds, ...(suggestion.value as string[])])] }))
      break
    case 'duplicate': {
      const team = (yield* getWorkspaceShell(userId, slug)).teams.find(t => t.id === issue.teamId)
      const canceled = team?.states.find(s => s.type === 'canceled')
      const target = yield* duplicateTarget(userId, slug, issue, String(suggestion.value))
      if (!canceled || !target) {
        return yield* new Conflict({ message: 'This suggestion no longer applies; reload', reason: 'SuggestionStale' })
      }
      yield* updateIssue(userId, slug, issue.identifier, Effect.succeed({ stateId: canceled.id }))
      yield* addComment(userId, slug, issue.identifier, Effect.succeed({ body: `Duplicate of ${target.identifier}` }))
    }
  }
  yield* decided(userId, issue, suggestion.id, 'accepted')
  return view
})

/** Dismisses a suggestion for good; anyone who can edit the issue. */
export const dismissSuggestion = Effect.fn('readiness.dismissSuggestion')(function* (userId: string, slug: string, identifier: string, suggestionId: string) {
  const { issue, suggestion } = yield* requirePendingSuggestion(userId, slug, identifier, suggestionId)
  yield* decided(userId, issue, suggestion.id, 'dismissed')
})

const decided = Effect.fn(function* (userId: string, issue: Issue, suggestionId: string, state: 'accepted' | 'dismissed') {
  if (!(yield* (yield* Readiness).decideSuggestion(suggestionId, { state, decidedBy: userId, at: yield* Clock.currentTimeMillis }))) {
    return yield* new Conflict({ message: 'This suggestion was already decided', reason: 'SuggestionDecided' })
  }
  yield* changed(issue.teamId, { identifier: issue.identifier, teamKey: issue.identifier.slice(0, issue.identifier.lastIndexOf('-')) })
})
