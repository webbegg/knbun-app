// Limits of boards (D14). The server reads them through `BoardsLimits`, so a test may lower them.

/** Live cards (boards included) of one workspace. */
export const CARDS_PER_WORKSPACE_MAX = 20_000
export const OPS_PER_BATCH_MAX = 500
/** Characters of a note's plain text. */
export const NOTE_TEXT_MAX = 100_000
export const TODO_ITEMS_MAX = 500
/** A top-level board is level 1. */
export const BOARD_DEPTH_MAX = 10

export interface BoardsLimitValues {
  readonly maxCardsPerWorkspace: number
  readonly maxOpsPerBatch: number
  readonly maxNoteText: number
  readonly maxTodoItems: number
  readonly maxBoardDepth: number
}

export const DEFAULT_LIMITS: BoardsLimitValues = {
  maxCardsPerWorkspace: CARDS_PER_WORKSPACE_MAX,
  maxOpsPerBatch: OPS_PER_BATCH_MAX,
  maxNoteText: NOTE_TEXT_MAX,
  maxTodoItems: TODO_ITEMS_MAX,
  maxBoardDepth: BOARD_DEPTH_MAX
}

/** Trashed cards are purged after this many days, applied batch ids after BATCH_KEEP_HOURS. */
export const TRASH_DAYS = 30
export const BATCH_KEEP_HOURS = 24
