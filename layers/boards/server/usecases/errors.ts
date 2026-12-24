import { Effect } from 'effect'
import { Conflict, Invalid, NotFound } from '#layers/core/shared/errors'
import type { DomainFailure } from '#layers/core/shared/errors'
import type { BoardNotFound, CardNotFound, CyclicMove, IdConflict, InvalidOp, RevisionConflict } from '../domain/errors'

/** What the boards use-cases fail with besides knbun's shared failures. */
export type BoardError = CardNotFound | BoardNotFound | RevisionConflict | CyclicMove | IdConflict | InvalidOp

/**
 * A boards error on knbun's wire contract: a stale rev is 409 with `reason: 'revision_conflict'`
 * and the stale cards' ids, a taken id 409 `id_conflict`, a missing card or board 404, and a
 * rejected op or move 400. Whichever workspace holds a taken id, the answer is the same.
 */
export function toDomainFailure(error: BoardError | DomainFailure): DomainFailure {
  switch (error._tag) {
    case 'RevisionConflict':
      return new Conflict({ message: 'Some cards changed since you loaded them', reason: 'revision_conflict', ids: error.conflicts.map(c => c.id) })
    case 'IdConflict':
      return new Conflict({ message: error.message, reason: 'id_conflict' })
    case 'CardNotFound':
    case 'BoardNotFound':
      return new NotFound({ message: error.message })
    case 'InvalidOp':
    case 'CyclicMove':
      return new Invalid({ message: error.message })
    default:
      return error
  }
}

/** Answers a boards use-case's errors as knbun's failures, for the HTTP edge. */
export const asDomainFailures = <A, E extends BoardError | DomainFailure, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, DomainFailure, R> =>
  Effect.mapError(effect, toDomainFailure)
