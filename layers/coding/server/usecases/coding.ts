import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { Cause, Clock, Effect } from 'effect'
import { Conflict, NotFound } from '#layers/core/shared/errors'
import { addComment, getIssue } from '#layers/issues/server/usecases/issues'
import { getProject } from '#layers/projects/server/usecases/projects'
import { Readiness } from '#layers/readiness/server/domain/ports'
import { AgentSessions, CodingUnavailable } from '#layers/agents/server/domain/ports'
import type { CodingRun, SessionRecord } from '#layers/agents/server/domain/ports'
import { RepoCheckouts } from '#layers/agents/server/repos/checkouts'
import { startServerSession } from '#layers/agents/server/usecases/runner'
import { attachSessionArtifact, closeSession, requireManager, requireVisible, resolveTarget } from '#layers/agents/server/usecases/sessions'
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import type { CodingDiff, OpenPrInput, StartCodingInput } from '../../shared/api'
import { allowedHosts, parseKnbunJson } from '../domain/knbun-json'
import { CodeHost, CodingSessions, SandboxCheck } from '../domain/ports'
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

/**
 * Sessions whose Open PR or Discard is under way (M6 S5): no run starts on them meanwhile, and a
 * second press waits its turn. One knbun process serves a workspace, so this lives in memory.
 */
const busy = new Set<string>()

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
  if (busy.has(sessionId)) {
    return yield* new CodingUnavailable({ reason: 'knbun is opening a PR from this session, or discarding it' })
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

/** The session's coding row, for a person who can see the session (404 otherwise). */
const visibleCoding = Effect.fn(function* (actorId: string, slug: string, sessionId: string) {
  const { record, workspace } = yield* requireVisible(actorId, slug, sessionId)
  const row = record.kind === 'coding' ? yield* (yield* CodingSessions).find(sessionId) : undefined
  if (!row) {
    return yield* new NotFound({ message: 'Coding session not found' })
  }
  return { record, row, workspace }
})

const copyOf = (row: CodingSessionRecord) => ({ path: row.path, branch: row.branch, base: row.baseCommit })

/** A coding session's changes against its base (M6 S5); none once its working copy is gone. */
export const codingDiff = Effect.fn('coding.diff')(function* (actorId: string, slug: string, sessionId: string) {
  const { row } = yield* visibleCoding(actorId, slug, sessionId)
  const base = { sessionId, branch: row.branch, baseCommit: row.baseCommit, prUrl: row.prUrl, testCommands: row.config.test }
  if (row.endedAt !== null || !existsSync(row.path)) {
    return { ...base, open: false, files: [], omitted: 0, totals: { files: 0, insertions: 0, deletions: 0 } } satisfies CodingDiff
  }
  const diff = yield* (yield* WorkingCopies).diff(row.checkoutPath, copyOf(row)).pipe(
    Effect.mapError(error => new Conflict({ message: error.reason, reason: 'WorkingCopyFailed' }))
  )
  return { ...base, open: true, ...diff } satisfies CodingDiff
})

/**
 * Holds the session for an Open PR or a Discard (owners and admins): it must be open, its copy
 * there, and no run going. While held, no run starts on it (`workingCopyForRun`).
 */
const heldForEnd = <A, E, R>(actorId: string, slug: string, sessionId: string, use: (held: { record: SessionRecord, row: CodingSessionRecord, workspace: { id: string } }) => Effect.Effect<A, E, R>) => Effect.gen(function* () {
  yield* requireManager(actorId, slug)
  const { row } = yield* visibleCoding(actorId, slug, sessionId)
  if (busy.has(sessionId)) {
    return yield* refuseEnd('running', 'knbun is already opening a PR from this session, or discarding it')
  }
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => busy.add(sessionId)),
    () => Effect.gen(function* () {
      // Read again under the hold: a run that started before it shows here.
      const { record, workspace } = yield* requireVisible(actorId, slug, sessionId)
      const fresh = (yield* (yield* CodingSessions).find(sessionId)) ?? row
      if (isFinalSessionState(record.state) || fresh.endedAt !== null) {
        return yield* refuseEnd('ended', fresh.prUrl ? `This session already opened ${fresh.prUrl}` : 'This coding session has ended')
      }
      if (record.runningSince !== null) {
        return yield* refuseEnd('running', 'The agent is still working; stop it or wait for it to finish')
      }
      return yield* use({ record, row: fresh, workspace })
    }),
    () => Effect.sync(() => busy.delete(sessionId))
  )
})

/** Why an Open PR or Discard is refused (409, with `reason`). */
export const END_REFUSALS = {
  running: 'CodingRunning',
  ended: 'CodingEnded',
  nothing: 'NothingToCommit',
  nested: 'NestedRepository',
  push: 'PushFailed',
  pr: 'PrFailed',
  noRepository: 'NoRepository'
} as const
const refuseEnd = (reason: keyof typeof END_REFUSALS, message: string) => new Conflict({ message, reason: END_REFUSALS[reason] })

/** The draft PR's body (M6 S5): the person's words, the issue in knbun, and how to verify. */
export function prBody(input: { body?: string, identifier: string, issueUrl: string, tests: readonly string[], actorName: string }): string {
  const tests = input.tests.length > 0
    ? ['Tests (from `knbun.json`):', ...input.tests.map(command => `- \`${command}\``)].join('\n')
    : 'No test commands in `knbun.json`.'
  return [input.body?.trim(), `Resolves [${input.identifier}](${input.issueUrl}) in knbun.`, tests, `Opened by knbun's coding agent for ${input.actorName}, as a draft to review.`]
    .filter(Boolean).join('\n\n')
}

const SUMMARY_MAX = 4_000

/**
 * Open PR (M6 S5, D1, D8): as knbun, with the workstation's credentials, commits every change as
 * the person, pushes the branch, opens a draft PR, links it on the session and the issue, and
 * ends the session (which removes the working copy). A failed push or PR leaves it open; a retry
 * reuses the commit.
 */
export const openCodingPr = Effect.fn('coding.openPr')(function* (actor: { id: string, name: string, email: string }, slug: string, sessionId: string, input: OpenPrInput, appUrl: string) {
  return yield* heldForEnd(actor.id, slug, sessionId, ({ record, row }) => Effect.gen(function* () {
    if (record.issue === null || row.projectId === null) {
      return yield* refuseEnd('noRepository', 'The issue or project of this session is gone')
    }
    const issue = yield* getIssue(actor.id, slug, record.issue)
    const project = yield* getProject(actor.id, slug, row.projectId)
    if (!project.repoUrl) {
      return yield* refuseEnd('noRepository', `The project "${project.name}" has no repository URL`)
    }
    const copies = yield* WorkingCopies
    const copy = copyOf(row)
    const lastAnswer = (yield* (yield* AgentSessions).activities(sessionId)).filter(a => a.kind === 'response').at(-1)?.body ?? ''
    const committed = yield* copies.commit(row.checkoutPath, copy, {
      title: `${issue.identifier}: ${issue.title}`,
      body: lastAnswer.slice(0, SUMMARY_MAX),
      author: { name: actor.name, email: actor.email }
    }).pipe(Effect.mapError(error => new Conflict({ message: error.reason, reason: 'WorkingCopyFailed' })))
    if (committed.type === 'nothing') {
      return yield* refuseEnd('nothing', 'There are no changes to commit')
    }
    if (committed.type === 'nested') {
      return yield* refuseEnd('nested', `The working copy has a repository inside it (${committed.paths.join(', ')}); ask the agent to remove its .git before opening a PR`)
    }
    const host = yield* CodeHost
    yield* host.push({ gitDir: copies.gitDir(row.checkoutPath, copy), branch: row.branch, repoUrl: project.repoUrl }).pipe(
      Effect.mapError(error => refuseEnd('push', error.reason))
    )
    const prUrl = yield* host.openPr({
      repoUrl: project.repoUrl,
      branch: row.branch,
      title: input.title ?? `${issue.identifier}: ${issue.title}`,
      body: prBody({ body: input.body, identifier: issue.identifier, issueUrl: `${appUrl}/${slug}/issue/${issue.identifier}`, tests: row.config.test, actorName: actor.name })
    }).pipe(Effect.mapError(error => refuseEnd('pr', error.reason)))

    yield* (yield* CodingSessions).setPrUrl(sessionId, prUrl)
    yield* attachSessionArtifact(sessionId, record.agent.id, slug, { kind: 'pr', url: prUrl, title: input.title ?? issue.title }).pipe(
      Effect.catch(error => Effect.logWarning(`[coding] linking ${prUrl} on session ${sessionId} failed: ${error.message}`))
    )
    yield* addComment(actor.id, slug, issue.identifier, Effect.succeed({ body: `Draft PR opened: ${prUrl}` })).pipe(
      Effect.catch(error => Effect.logWarning(`[coding] commenting ${prUrl} on ${issue.identifier} failed: ${error.message}`))
    )
    yield* closeSession(sessionId, { state: 'complete', summary: `Draft PR opened: ${prUrl}`, outcome: 'success' })
    return { prUrl }
  }))
})

/** Discard (M6 S5): ends the session; its working copy and branch go with it. */
export const discardCoding = Effect.fn('coding.discard')(function* (actor: { id: string, name: string }, slug: string, sessionId: string) {
  return yield* heldForEnd(actor.id, slug, sessionId, () => Effect.gen(function* () {
    yield* closeSession(sessionId, { state: 'complete', summary: `Discarded by ${actor.name}`, outcome: 'failed' })
    return { discarded: true }
  }))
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
