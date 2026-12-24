import { Schema } from 'effect'
import { CardColor, NewCard } from './card'
import { CardId } from './ids'

/**
 * Batched mutations. Canvas drags, undo/redo and future MCP batches all go through here.
 * `rev` is the card's rev when the client last saw it; ops on cards created earlier in the
 * same batch skip the check. A batch bumps each touched card's rev exactly once.
 */
export const CreateOp = Schema.TaggedStruct('create', { card: NewCard })

export const CardPatch = Schema.Struct({
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite),
  w: Schema.optionalKey(Schema.Finite),
  h: Schema.optionalKey(Schema.Finite),
  z: Schema.optionalKey(Schema.Finite),
  color: Schema.optionalKey(Schema.NullOr(CardColor)),
  /** Full replacement, validated against the card's type. Notes: only `doc` is needed. */
  content: Schema.optionalKey(Schema.Unknown)
})
export type CardPatch = typeof CardPatch.Type

export const UpdateOp = Schema.TaggedStruct('update', { id: CardId, rev: Schema.Int, set: CardPatch })

/** Where a move goes: always a board (a card never leaves the boards), never null. */
export const Destination = Schema.Struct({
  boardId: CardId,
  /** `null` = onto the board canvas. */
  columnId: Schema.NullOr(CardId),
  /** Order inside the column; omitted = append at the end. */
  order: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite)
})
export type Destination = typeof Destination.Type

export const MoveOp = Schema.TaggedStruct('move', { id: CardId, rev: Schema.Int, to: Destination })

/** Moves the card to the trash. */
export const DeleteOp = Schema.TaggedStruct('delete', { id: CardId, rev: Schema.Int })

/** Takes a card this client just trashed back out of the trash (undo of delete). */
export const RestoreOp = Schema.TaggedStruct('restore', { id: CardId, rev: Schema.Int })

export const Op = Schema.Union([CreateOp, UpdateOp, MoveOp, DeleteOp, RestoreOp])
export type Op = typeof Op.Type

/** `batchId`: a client-chosen id; a repeated id is answered with the first result (safe retries). */
export const OpsRequest = Schema.Struct({
  ops: Schema.Array(Op),
  batchId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(64)))
})
export type OpsRequest = typeof OpsRequest.Type

export const RevResult = Schema.Struct({ id: CardId, rev: Schema.Int })
export type RevResult = typeof RevResult.Type

export const OpsResult = Schema.Struct({ results: Schema.Array(RevResult) })
export type OpsResult = typeof OpsResult.Type
