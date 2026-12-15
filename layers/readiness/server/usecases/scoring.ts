import { createHash } from 'node:crypto'
import { Cause, Clock, Effect, Schedule } from 'effect'
import { NotFound } from '#layers/core/shared/errors'
import { teamTopic } from '#layers/core/shared/realtime'
import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { IssueEvents } from '#layers/issues/server/domain/ports'
import { getIssue } from '#layers/issues/server/usecases/issues'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import { issueIdentifier } from '#layers/issues/shared/domain'
import { AGENT_BUSY, DecisionModel, NOT_SET_UP } from '#layers/agents/server/usecases/decision-model'
import { READINESS_FIELDS, readinessVerdict } from '../../shared/readiness'
import type { ReadinessField, ReadinessScores } from '../../shared/readiness'
import type { ReadinessView } from '../../shared/api'
import { Readiness } from '../domain/ports'
import type { IssueForScoring, ReadinessRecord } from '../domain/ports'
import { ReadinessWork } from '../infrastructure/readiness-work'

/** Automatic checks a workspace may make in an hour (M5 D6); more wait as `pending`. */
export const READINESS_AUTO_PER_HOUR = 60
/** How many waiting checks one run of the job takes on. */
export const READINESS_JOB_BATCH = 20
/** How far down the queue one run looks for checks it may run, passing over held ones. */
const READINESS_JOB_SCAN = READINESS_JOB_BATCH * 10
const HOUR = 60 * 60 * 1000

const QUESTION = 'How ready is this issue to be worked on by a developer or a coding agent who picks it up next? Score only what the text says.'

/** What each field asks the model (M5 S1). */
const FIELD_ASKS: Record<ReadinessField, string> = {
  problem: 'The problem or need is stated',
  acceptance: 'Testable acceptance criteria',
  scope: 'Bounded scope: what is in and what is out',
  clarity: 'Unambiguous wording',
  anchors: 'Pointers into the code: files, modules or screens',
  dependencies: 'Dependencies and possible duplicates named, or none',
  risks: 'Risks named',
  size: 'Small enough for one unit of work',
  verify: 'How to verify it is done'
}

/** A hash of the text that is scored: a different one means the score is out of date. */
export const textHash = (title: string, description: string) => createHash('sha256').update(`${title}\n${description}`).digest('hex')

const changed = (info: IssueForScoring) => Effect.flatMap(Effect.service(IssueEvents), events =>
  events.publish(teamTopic(info.teamId), { scope: 'issue', teamKey: info.teamKey, identifier: issueIdentifier(info.teamKey, info.number) }))

/**
 * Scores the issue now (M5 S3), with the decision model, and stores the result beside it: the
 * scores and verdict; or, when the agent is busy, the check left pending for the job; or any
 * other abstain with its reason, the earlier scores kept. An issue gone or in the trash is left.
 * An automatic check (`asked` false) while the built-in agent is not set up stores and
 * announces nothing: a workspace without the agent gets no readiness rows at all.
 */
export const scoreReadiness = Effect.fn('readiness.score')(function* (issueId: string, { asked = false }: { asked?: boolean } = {}) {
  const readiness = yield* Readiness
  const info = yield* readiness.issueForScoring(issueId)
  if (!info || info.deleted) {
    return
  }
  const result = yield* DecisionModel.score({
    workspaceId: info.workspaceId,
    question: QUESTION,
    fields: READINESS_FIELDS.map(field => ({ id: field, label: FIELD_ASKS[field] })),
    context: `${info.title}\n\n${info.description}`
  })
  const at = yield* Clock.currentTimeMillis
  if ('scores' in result) {
    // `score` checked every field and range, so these are the rubric's scores.
    const scores = result.scores as ReadinessScores
    const { total, verdict } = readinessVerdict(scores)
    yield* readiness.saveScore(issueId, { scores, total, verdict, textHash: textHash(info.title, info.description), runId: null, at })
  } else if (result.abstained === AGENT_BUSY) {
    yield* readiness.markPending(issueId, at)
  } else if (result.abstained === NOT_SET_UP && !asked) {
    return
  } else {
    yield* readiness.saveAbstain(issueId, { reason: result.abstained, at })
  }
  yield* changed(info)
})

/** Takes one automatic check for the issue if the hourly limits allow it (D6), recording it. */
const takeAutoCheck = (work: ReadinessWork['Service'], issueId: string, workspaceId: string, now: number) => {
  const last = work.autoMarks.get(issueId)
  if (last !== undefined && now - last < HOUR) {
    return false
  }
  const recent = (work.windows.get(workspaceId) ?? []).filter(at => now - at < HOUR)
  if (recent.length >= READINESS_AUTO_PER_HOUR) {
    work.windows.set(workspaceId, recent)
    return false
  }
  work.windows.set(workspaceId, [...recent, now])
  work.autoMarks.set(issueId, now)
  return true
}

/**
 * An automatic check (M5 S3, D5): a Backlog issue whose text differs from what was scored is
 * scored if the hourly limits allow, else left `pending` for the job.
 */
export const autoCheck = Effect.fn('readiness.autoCheck')(function* (issueId: string) {
  const readiness = yield* Readiness
  const info = yield* readiness.issueForScoring(issueId)
  if (!info || info.deleted || info.stateType !== 'backlog') {
    return
  }
  const current = yield* readiness.find(issueId)
  if (current?.state === 'scored' && current.scoredTextHash === textHash(info.title, info.description)) {
    return
  }
  const now = yield* Clock.currentTimeMillis
  if (!takeAutoCheck(yield* ReadinessWork, issueId, info.workspaceId, now)) {
    yield* readiness.markPending(issueId, now)
    yield* changed(info)
    return
  }
  yield* scoreReadiness(issueId)
})

/**
 * Runs `effect` after the write or request that asked for it, in the app's scope, telling
 * every open stream (it is nobody's request). Nothing escapes: a failure is logged.
 */
export const inBackground = Effect.fn(function* (what: string, effect: Effect.Effect<void, unknown, Readiness | ReadinessWork | IssueEvents | Effect.Services<ReturnType<typeof scoreReadiness>>>) {
  const work = yield* ReadinessWork
  const services = yield* Effect.context<Exclude<Effect.Services<ReturnType<typeof scoreReadiness>>, IssueEvents> | ReadinessWork>()
  yield* work.fork(effect.pipe(
    Effect.provide(issueEventsOn(null)),
    Effect.provide(services),
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[readiness] ${what} failed`, cause))
  ) as Effect.Effect<void>)
})

/**
 * The job (M5 S3): scores up to a batch of waiting checks, oldest first, as the hourly limits
 * allow at `now`; held ones stay pending for its next run, and are passed over so they never
 * starve the rest. A check whose issue is in the trash leaves the queue.
 */
export const scorePendingReadiness = Effect.fn('readiness.job')(function* (now: number) {
  const readiness = yield* Readiness
  const work = yield* ReadinessWork
  let started = 0
  for (const issueId of yield* readiness.pendingIssues(READINESS_JOB_SCAN)) {
    if (started >= READINESS_JOB_BATCH) {
      return
    }
    const info = yield* readiness.issueForScoring(issueId)
    if (!info || info.deleted) {
      yield* readiness.cancelPending(issueId)
      continue
    }
    if (!takeAutoCheck(work, issueId, info.workspaceId, now)) {
      continue
    }
    started++
    yield* inBackground(`scoring ${issueId}`, scoreReadiness(issueId))
  }
})

/** The job's loop: every 10 minutes, at startup too. A failed run is logged. */
export const readinessJob = Effect.gen(function* () {
  yield* Effect.flatMap(Clock.currentTimeMillis, scorePendingReadiness).pipe(
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning('[readiness] the job failed', cause))
  )
}).pipe(Effect.repeat(Schedule.spaced('10 minutes')), Effect.asVoid)

// What people read and ask for.

const viewOf = (record: ReadinessRecord, issue: { title: string, description: string }): ReadinessView => ({
  state: record.state,
  scores: record.scores,
  total: record.total,
  verdict: record.verdict,
  holding: record.scores === null ? [] : readinessVerdict(record.scores).holding,
  abstainReason: record.abstainReason,
  scoredAt: record.scoredAt,
  requestedAt: record.requestedAt,
  outOfDate: record.scores !== null && record.scoredTextHash !== textHash(issue.title, issue.description)
})

/** The issue's readiness, or null when it was never scored; anyone who can see the issue. */
export const getReadiness = Effect.fn('readiness.get')(function* (userId: string, slug: string, identifier: string) {
  const issue = yield* getIssue(userId, slug, identifier)
  const record = yield* (yield* Readiness).find(issue.id)
  return record === undefined ? null : viewOf(record, issue)
})

/** A press of "Check readiness" within this long of a waiting check starts nothing new (spend, D6). */
export const CHECK_REPEAT_MS = 60_000

/**
 * "Check readiness" (M5 S3): anyone who can see the issue, past the hourly limits; answers with
 * the check pending. A press while a check a person asked for in the last minute still waits
 * starts nothing: every check is a model call in the daily budget. (A check the hourly limit
 * holds does not count: the press runs it.)
 */
export const checkReadiness = Effect.fn('readiness.check')(function* (userId: string, slug: string, identifier: string) {
  const issue = yield* getIssue(userId, slug, identifier)
  const readiness = yield* Readiness
  const work = yield* ReadinessWork
  const now = yield* Clock.currentTimeMillis
  const current = yield* readiness.find(issue.id)
  const lastAsked = work.asked.get(issue.id)
  if (current?.state === 'pending' && lastAsked !== undefined && now - lastAsked < CHECK_REPEAT_MS) {
    return viewOf(current, issue)
  }
  work.asked.set(issue.id, now)
  yield* readiness.markPending(issue.id, now)
  yield* inBackground(`scoring ${issue.identifier}`, scoreReadiness(issue.id, { asked: true }))
  return viewOf((yield* readiness.find(issue.id))!, issue)
})

/** A team's verdicts by issue id, for anyone in the team (M5 S4). */
export const getTeamVerdicts = Effect.fn('readiness.team')(function* (userId: string, slug: string, teamKey: string) {
  const team = (yield* getWorkspaceShell(userId, slug)).teams.find(t => t.key === teamKey.toUpperCase())
  if (!team) {
    return yield* new NotFound({ message: 'Team not found' })
  }
  return yield* (yield* Readiness).teamVerdicts(team.id)
})
