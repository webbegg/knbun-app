import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { Cause, Clock, Effect } from 'effect'
import { Conflict, NotFound } from '#layers/core/shared/errors'
import { getIssue } from '#layers/issues/server/usecases/issues'
import { getProject } from '#layers/projects/server/usecases/projects'
import { Readiness } from '#layers/readiness/server/domain/ports'
import { CodingUnavailable } from '#layers/agents/server/domain/ports'
import type { CodingRun } from '#layers/agents/server/domain/ports'
import { RepoCheckouts } from '#layers/agents/server/repos/checkouts'
import { startServerSession } from '#layers/agents/server/usecases/runner'
import { requireManager, resolveTarget } from '#layers/agents/server/usecases/sessions'
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import type { StartCodingInput } from '../../shared/api'
import { allowedHosts, parseKnbunJson } from '../domain/knbun-json'
import { CodingSessions, SandboxCheck } from '../domain/ports'
import type { CodingSessionRecord } from '../domain/ports'
import { WorkingCopies } from '../infrastructure/working-copies'

// Coding sessions (M6 S1, S2): an owner or admin starts one on a Ready issue of a project with a
// repository; knbun's agent works in the session's own working copy, which goes when it ends.

/** Why a coding session does not start (409, with `reason`). */
export const CODING_REFUSALS = {
  noRepository: 'NoRepository',
  notReady: 'NotReady',
  running: 'CodingRunning',
  noSandbox: 'SandboxUnavailable',
  repository: 'RepositoryUnavailable',
  knbunJson: 'InvalidKnbunJson',
  workingCopy: 'WorkingCopyFailed'
} as const

const refuse = (reason: keyof typeof CODING_REFUSALS, message: string) => new Conflict({ message, reason: CODING_REFUSALS[reason] })

/** Removes the working copy and its branch, then marks it removed; one already removed is left alone. */
const removeCopy = Effect.fn('coding.removeCopy')(function* (row: CodingSessionRecord) {
  if (row.endedAt !== null) return
  yield* (yield* WorkingCopies).remove(row.checkoutPath, { path: row.path, branch: row.branch, base: row.baseCommit })
  yield* (yield* CodingSessions).markEnded(row.sessionId, yield* Clock.currentTimeMillis)
})

/** The session ended (M6 S2): its working copy and branch go. */
export const endWorkingCopy = Effect.fn('coding.end')(function* (sessionId: string) {
  const row = yield* (yield* CodingSessions).find(sessionId)
  if (row) yield* removeCopy(row)
})

/** The working copies of the issue's coding sessions that ended without saying so (an agent removed, a failed start). */
const settleIssue = Effect.fn(function* (issueId: string) {
  for (const row of yield* (yield* CodingSessions).openForIssue(issueId)) {
    if (isFinalSessionState(row.sessionState)) yield* removeCopy(row)
  }
})

/** Removes every working copy whose session has ended; a failure is logged, not raised. */
export const sweepWorkingCopies = Effect.gen(function* () {
  for (const row of yield* (yield* CodingSessions).openOfEndedSessions()) {
    yield* removeCopy(row)
  }
}).pipe(Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.logError('[coding] removing ended working copies failed', cause)))

/** A coding run's working copy (the `CodingWorkspace` port): only while the session has one on disk. */
export const workingCopyForRun = Effect.fn('coding.forRun')(function* (sessionId: string) {
  const row = yield* (yield* CodingSessions).find(sessionId)
  if (!row || row.endedAt !== null) {
    return yield* new CodingUnavailable({ reason: 'This coding session has no working copy' })
  }
  if (!existsSync(row.path)) {
    return yield* new CodingUnavailable({ reason: 'This coding session\'s working copy is gone' })
  }
  // knbun's repositories: `<reposDir>/<workspace>/<project>` is the checkout.
  return {
    cwd: row.path,
    testCommands: row.config.test,
    allowedHosts: allowedHosts(row.config),
    denyRead: [dirname(dirname(row.checkoutPath))],
    setup: row.setupAt === null && row.config.setup.length > 0 ? row.config.setup : null
  } satisfies CodingRun
})

/** The setup commands ran (M6 S4): later runs have none. */
export const setupDone = Effect.fn('coding.setupDone')(function* (sessionId: string) {
  yield* (yield* CodingSessions).markSetupDone(sessionId, yield* Clock.currentTimeMillis)
})

/** The working copy's changes against its base, as one line, after a run (M6 S3). */
export const workingCopyChanges = Effect.fn('coding.changes')(function* (sessionId: string) {
  const row = yield* (yield* CodingSessions).find(sessionId)
  if (!row || row.endedAt !== null) return null
  const summary = yield* (yield* WorkingCopies).summary(row.checkoutPath, { path: row.path, branch: row.branch, base: row.baseCommit })
  return `Changes so far: ${summary.files} file${summary.files === 1 ? '' : 's'}, +${summary.insertions} −${summary.deletions}`
})

/** The first prompt: the issue (its description is in the fenced briefing), then the person's own words. */
export function codingPrompt(identifier: string, title: string, prompt: string | undefined): string {
  const ask = `Resolve issue ${identifier} ("${title}"). Its description and context are in your briefing.`
  return prompt ? `${ask}\n\n${prompt}` : ask
}

/**
 * Starts a coding session (M6 S1, S2, D3): owners and admins, on an issue whose project has a
 * repository, Ready unless `confirmNotReady`, with no other open coding session, on a server
 * that can sandbox commands, and a valid `knbun.json`. Refused with nothing written. Then M3's
 * start (its limits, budget and slots), whose `prepare` makes the working copy at the refreshed
 * checkout's commit and records it, before the first run.
 */
export const startCoding = Effect.fn('coding.start')(function* (actorId: string, slug: string, identifier: string, input: StartCodingInput) {
  const workspace = yield* requireManager(actorId, slug)
  const issue = yield* getIssue(actorId, slug, identifier.trim().toUpperCase())
  if (issue.deletedAt !== null) {
    return yield* new NotFound({ message: `${issue.identifier} is in the trash` })
  }
  if (issue.projectId === null) {
    return yield* refuse('noRepository', `${issue.identifier} is in no project; coding needs its project's repository`)
  }
  const project = yield* getProject(actorId, slug, issue.projectId)
  if (!project.repoUrl) {
    return yield* refuse('noRepository', `The project "${project.name}" has no repository URL`)
  }
  const verdict = (yield* (yield* Readiness).find(issue.id))?.verdict ?? null
  if (verdict !== 'ready' && input.confirmNotReady !== true) {
    return yield* refuse('notReady', `${issue.identifier} is not Ready; confirm to start anyway`)
  }
  yield* settleIssue(issue.id)
  if ((yield* (yield* CodingSessions).openForIssue(issue.id)).length > 0) {
    return yield* refuse('running', `${issue.identifier} already has an open coding session`)
  }
  const checker = yield* SandboxCheck
  const sandbox = yield* Effect.promise(() => checker.check())
  if (!sandbox.ok) {
    return yield* refuse('noSandbox', sandbox.reason)
  }

  return yield* Effect.scoped(Effect.gen(function* () {
    // The checkout is refreshed and held (never refreshed under us) until the working copy is made.
    const checkout = yield* (yield* RepoCheckouts).checkoutFor({ workspaceId: workspace.id, id: project.id, repoUrl: project.repoUrl }).pipe(
      Effect.mapError(error => refuse('repository', error.reason))
    )
    const copies = yield* WorkingCopies
    const parsed = parseKnbunJson(yield* copies.readKnbunJson(checkout.path).pipe(Effect.mapError(error => refuse('knbunJson', error.reason))))
    if (!parsed.ok) {
      return yield* refuse('knbunJson', parsed.error)
    }
    return yield* startServerSession(workspace, actorId, {
      kind: 'coding',
      prompt: codingPrompt(issue.identifier, issue.title, input.prompt?.trim() || undefined),
      target: agent => resolveTarget(actorId, slug, agent, { issue: issue.identifier }),
      prepare: sessionId => Effect.gen(function* () {
        const copy = yield* copies.create(checkout.path, { sessionId, identifier: issue.identifier }).pipe(Effect.mapError(error => refuse('workingCopy', error.reason)))
        const added = yield* (yield* CodingSessions).insert({
          sessionId, issueId: issue.id, projectId: project.id, checkoutPath: checkout.path, path: copy.path, branch: copy.branch, baseCommit: copy.base,
          config: parsed.config, createdAt: yield* Clock.currentTimeMillis
        }).pipe(Effect.onExit(exit => exit._tag === 'Success' && exit.value ? Effect.void : copies.remove(checkout.path, copy)))
        if (!added) {
          return yield* refuse('running', `${issue.identifier} already has an open coding session`)
        }
      })
    }).pipe(
      // A start that failed after its session was made leaves an ended session: its copy goes now.
      Effect.onError(() => settleIssue(issue.id).pipe(Effect.ignore))
    )
  }))
})
