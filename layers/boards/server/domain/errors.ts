import { Schema } from 'effect'
import { CardId } from '../../shared/ids'

// What applying ops can fail with, ported from mosnote. The use-cases fail with these; the
// HTTP edge translates them onto knbun's shared failures (usecases/errors.ts).

export class CardNotFound extends Schema.TaggedError<CardNotFound>()('CardNotFound', {
  id: Schema.String
}) {
  override get message() {
    return `Card ${this.id} not found`
  }
}

export class BoardNotFound extends Schema.TaggedError<BoardNotFound>()('BoardNotFound', {
  id: Schema.String
}) {
  override get message() {
    return `Board ${this.id} not found`
  }
}

export const CardConflict = Schema.Struct({ id: CardId, expectedRev: Schema.Number, actualRev: Schema.Number })
export type CardConflict = typeof CardConflict.Type

/** A stale rev anywhere rejects the whole batch. */
export class RevisionConflict extends Schema.TaggedError<RevisionConflict>()('RevisionConflict', {
  conflicts: Schema.Array(CardConflict)
}) {
  override get message() {
    return `Revision conflict on ${this.conflicts.map(c => c.id).join(', ')}`
  }
}

export class CyclicMove extends Schema.TaggedError<CyclicMove>()('CyclicMove', {
  id: CardId,
  target: CardId
}) {
  override get message() {
    return `Cannot move board ${this.id} into itself or one of its descendants`
  }
}

export class IdConflict extends Schema.TaggedError<IdConflict>()('IdConflict', {
  id: Schema.String
}) {
  override get message() {
    return `Id ${this.id} already exists`
  }
}

export class InvalidOp extends Schema.TaggedError<InvalidOp>()('InvalidOp', {
  reason: Schema.String
}) {
  override get message() {
    return this.reason
  }
}
