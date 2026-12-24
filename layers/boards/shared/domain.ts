import { Schema } from 'effect'
import { BoardCard, Card } from './card'

export const BOARD_TITLE_MAX = 200
export const DEFAULT_BOARD_TITLE = 'New board'

/** A top-level board in a list. */
export const BoardSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  icon: Schema.NullOr(Schema.String),
  /** Null for a board of the workspace itself. Fixed at creation. */
  projectId: Schema.NullOr(Schema.String),
  /** Null once the creator's account is gone. */
  createdBy: Schema.NullOr(Schema.String),
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  updatedAt: Schema.Number
})
export type BoardSummary = typeof BoardSummary.Type
export const BoardSummaries = Schema.mutable(Schema.Array(BoardSummary))

/** A live board with its breadcrumb (top-level board first, the board itself last) and the cards on it. */
export const BoardView = Schema.Struct({
  board: BoardCard,
  path: Schema.mutable(Schema.Array(BoardCard)),
  projectId: Schema.NullOr(Schema.String),
  cards: Schema.mutable(Schema.Array(Card))
})
export type BoardView = typeof BoardView.Type

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))

/** Optional fields are `optionalKey` (absent, never undefined): JSON has no undefined. */
export const CreateBoardPayload = Schema.Struct({
  title: Schema.optionalKey(Schema.Trim.check(
    Schema.isMinLength(1, { message: 'Enter a title' }),
    Schema.isMaxLength(BOARD_TITLE_MAX, { message: `Use at most ${BOARD_TITLE_MAX} characters` })
  )),
  /** Absent or null: a board of the workspace itself. */
  projectId: Schema.optionalKey(Schema.NullOr(Id))
})
export type CreateBoardInput = typeof CreateBoardPayload.Encoded
export type NewBoardInput = typeof CreateBoardPayload.Type

/** Which boards a list covers: every one (`projectId` absent), workspace-level ones (null), or one project's. */
export interface BoardFilter {
  projectId?: string | null
}
