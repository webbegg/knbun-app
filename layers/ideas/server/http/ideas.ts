import { Effect, Layer } from 'effect'
import { HttpServerResponse } from 'effect/http'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import * as Ideas from '../usecases/ideas'
import * as Evaluation from '../usecases/evaluation'
import * as Decide from '../usecases/decide'
import * as Replies from '../usecases/replies'
import { keepGuidance } from '../usecases/keep-guidance'
import * as Resurface from '../usecases/resurface'

/**
 * The signed-in user's id, then `use`, answering domain failures; changes are tagged with the
 * tab. Accepting a proposal creates issues as the approver, so their events are tagged too.
 */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(Layer.mergeAll(liveUpdatesOn(requestOriginOf(event)), issueEventsOn(requestOriginOf(event)))))
))

export const IdeasHandlers = HttpApiBuilder.group(Api, 'ideas', handlers => Effect.succeed(handlers
  .handle('list', ({ params, query }) => asUser(userId => Ideas.listIdeas(userId, params.slug, query)))
  // A repeated clientKey answers 200 with the stored idea instead of the endpoint's 201.
  .handle('capture', ({ params, payload }) => asUser(userId => Effect.map(
    Ideas.captureIdea(userId, params.slug, payload),
    ({ idea, created }) => created ? idea : HttpServerResponse.jsonUnsafe(idea, { status: 200 })
  )))
  .handle('get', ({ params }) => asUser(userId => Ideas.getIdea(userId, params.slug, params.ideaId)))
  .handle('delete', ({ params }) => asUser(userId => Ideas.deleteIdea(userId, params.slug, params.ideaId)))
  .handle('evaluate', ({ params }) => asUser(userId => Evaluation.evaluateIdea(userId, params.slug, params.ideaId)))
  .handle('reopen', ({ params }) => asUser(userId => Evaluation.reopenIdea(userId, params.slug, params.ideaId)))
  .handle('answer', ({ params, payload }) => asUser(userId => Evaluation.answerIdea(userId, params.slug, params.ideaId, payload.body)))
  .handle('accept', ({ params, payload }) => asUser(userId => Decide.acceptProposal(userId, params.slug, params.ideaId, params.proposalId, payload)))
  .handle('reject', ({ params, payload }) => asUser(userId => Decide.rejectProposal(userId, params.slug, params.ideaId, params.proposalId, payload)))
  .handle('reply', ({ params, payload }) => asUser(userId => Replies.replyToProposal(userId, params.slug, params.ideaId, params.proposalId, payload.body)))
  .handle('aside', ({ params, payload }) => asUser(userId => Replies.putProposalAside(userId, params.slug, params.ideaId, params.proposalId, payload.draft)))
  .handle('unaside', ({ params }) => asUser(userId => Replies.bringProposalBack(userId, params.slug, params.ideaId, params.proposalId)))
  .handle('keep', ({ params, payload }) => asUser(userId => keepGuidance(userId, params.slug, params.ideaId, params.proposalId, payload)))
  .handle('suggestions', ({ params }) => asUser(userId => Resurface.listSuggestions(userId, params.slug, params.projectId)))
  .handle('reopenSuggestion', ({ params }) => asUser(userId => Resurface.reopenSuggestedIdea(userId, params.slug, params.projectId, params.ideaId)))
  .handle('dismissSuggestion', ({ params }) => asUser(userId => Resurface.dismissSuggestion(userId, params.slug, params.projectId, params.ideaId)))
))
