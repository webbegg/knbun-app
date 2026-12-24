import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import { Invalid } from '#layers/core/shared/errors'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import type { BoardFilter } from '../../shared/domain'
import { parseRefTargets, REF_QUERY_MAX, REF_TARGETS_MAX } from '../../shared/refs'
import * as Boards from '../usecases/boards'
import { asDomainFailures } from '../usecases/errors'
import type { BoardError } from '../usecases/errors'

/**
 * The signed-in user's id, then `use`, answering failures (the boards errors translated onto
 * knbun's); changes are tagged with the tab.
 */
const asUser = <A, E extends BoardError | DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(asDomainFailures(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
)))

/** `?projectId=none` means workspace-level boards only. */
const toFilter = ({ projectId }: { projectId?: string }): BoardFilter => ({
  ...projectId !== undefined && { projectId: projectId === 'none' ? null : projectId }
})

export const BoardsHandlers = HttpApiBuilder.group(Api, 'boards', handlers => Effect.succeed(handlers
  .handle('list', ({ params, query }) => asUser(userId => Boards.listBoards(userId, params.slug, toFilter(query))))
  .handle('create', ({ params, payload }) => asUser(userId => Boards.createBoard(userId, params.slug, payload)))
  .handle('refs', ({ params, query }) => asUser(userId => Effect.gen(function* () {
    const targets = parseRefTargets(query.targets)
    if (!targets) {
      return yield* new Invalid({ message: `targets: 1 to ${REF_TARGETS_MAX} kind:id pairs (issue, doc or idea), comma-separated` })
    }
    return yield* Boards.resolveRefs(userId, params.slug, targets)
  })))
  .handle('refSearch', ({ params, query }) => asUser(userId => Effect.gen(function* () {
    const q = query.q.trim()
    if (q.length < 1 || query.q.length > REF_QUERY_MAX) {
      return yield* new Invalid({ message: `q: 1 to ${REF_QUERY_MAX} characters` })
    }
    return yield* Boards.searchRefTargets(userId, params.slug, q)
  })))
  .handle('get', ({ params }) => asUser(userId => Boards.getBoard(userId, params.slug, params.boardId)))
  .handle('applyOps', ({ params, payload }) => asUser(userId => Boards.applyBoardOps(userId, params.slug, payload)))
))
