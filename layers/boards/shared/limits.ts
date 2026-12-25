// Limits of boards (D14). The server reads them through `BoardsLimits`, so a test may lower them.

/** Live cards (boards included) of one workspace. */
export const CARDS_PER_WORKSPACE_MAX = 20_000
export const OPS_PER_BATCH_MAX = 500
/** Characters of a note's plain text. */
export const NOTE_TEXT_MAX = 100_000
export const TODO_ITEMS_MAX = 500
/** A top-level board is level 1. */
export const BOARD_DEPTH_MAX = 10
/** Characters of a note's TipTap document, serialized as JSON (its plain text may be short while attributes are not). */
export const NOTE_DOC_JSON_MAX = 1_000_000
/** Characters of a board, column or to-do title. */
export const CARD_TITLE_MAX = 500
/** Characters of one to-do item's text. */
export const TODO_ITEM_TEXT_MAX = 2_000
/** Characters of a card's color. */
export const CARD_COLOR_MAX = 32
/** Characters of a line's label. */
export const LINE_LABEL_MAX = 500
/** Characters of a board's icon name and of a to-do item's id. */
export const CARD_ICON_MAX = 64
export const TODO_ITEM_ID_MAX = 64
/** Characters of the id a ref card points at (issue, document and idea ids are UUIDs). */
export const REF_TARGET_ID_MAX = 64
/** Characters of a column order key a client sends (keys grow about one character per six inserts at one spot). */
export const ORDER_KEY_MAX = 256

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
