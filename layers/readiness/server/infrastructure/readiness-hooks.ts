import { Effect, Layer } from 'effect'
import { IssueHooks } from '#layers/issues/server/domain/ports'
import type { IssueEvents, IssueHooksShape } from '#layers/issues/server/domain/ports'
import type { Events } from '#layers/core/server/realtime/service'
import { autoCheck, inBackground } from '../usecases/scoring'
import { triageIssue } from '../usecases/triage'
import type { ReadinessWork } from './readiness-work'

type Services = Exclude<Effect.Services<ReturnType<typeof autoCheck>> | Effect.Services<ReturnType<typeof triageIssue>>, IssueEvents> | Events | ReadinessWork

/**
 * The issues layer's hook port (M5 S3, D2): a Backlog issue created, or its title or
 * description changed, is checked in the background, forked into the app's scope so the write
 * never waits on it or fails with it. The issues layer never imports readiness. Only cheap
 * filtering runs before the fork (the port's contract).
 */
export const IssueHooksLive = Layer.effect(IssueHooks, Effect.gen(function* () {
  const services = yield* Effect.context<Services | ReadinessWork>()
  const check = (issueId: string) => inBackground(`checking ${issueId}`, autoCheck(issueId)).pipe(Effect.provide(services))
  // A new issue, whatever its state, also gets its triage suggestions (M5 S6).
  const triage = (issue: Parameters<IssueHooksShape['onCreated']>[0]) => inBackground(`triaging ${issue.issueId}`, triageIssue(issue)).pipe(Effect.provide(services))
  return {
    onCreated: issue => Effect.andThen(issue.stateType === 'backlog' ? check(issue.issueId) : Effect.void, triage(issue)),
    onUpdated: (issue, { textChanged }) => issue.stateType === 'backlog' && textChanged ? check(issue.issueId) : Effect.void
  } satisfies IssueHooksShape
}))
