import { Schema } from 'effect'
import { CardId } from './ids'
import { CARD_COLOR_MAX, CARD_ICON_MAX, CARD_TITLE_MAX, LINE_LABEL_MAX, REF_TARGET_ID_MAX, TODO_ITEM_ID_MAX, TODO_ITEM_TEXT_MAX } from './limits'

const Title = Schema.String.check(Schema.isMaxLength(CARD_TITLE_MAX))
/** A card's color, bounded. */
export const CardColor = Schema.String.check(Schema.isMaxLength(CARD_COLOR_MAX))

// ---------------------------------------------------------------------------
// Per-type content (phase 1: note, board, column, todo, line; phase 2: ref)
// ---------------------------------------------------------------------------

/** TipTap JSON is canonical; markdown and plain text are projections recomputed on save. */
export const NoteContent = Schema.Struct({
  doc: Schema.Unknown,
  markdown: Schema.String,
  text: Schema.String
})

export const BoardContent = Schema.Struct({
  title: Title,
  icon: Schema.NullOr(Schema.String.check(Schema.isMaxLength(CARD_ICON_MAX)))
})

export const ColumnContent = Schema.Struct({
  title: Title,
  collapsed: Schema.Boolean
})

export const TodoItem = Schema.Struct({ id: Schema.String.check(Schema.isMaxLength(TODO_ITEM_ID_MAX)), text: Schema.String.check(Schema.isMaxLength(TODO_ITEM_TEXT_MAX)), done: Schema.Boolean })
export type TodoItem = typeof TodoItem.Type

export const TodoContent = Schema.Struct({
  title: Title,
  items: Schema.Array(TodoItem)
})

/** One end of a line: attached to a card on the same board (it follows the card) or a free point. */
export const LineEnd = Schema.Union([
  Schema.TaggedStruct('card', { id: CardId }),
  Schema.TaggedStruct('point', { x: Schema.Finite, y: Schema.Finite })
])
export type LineEnd = typeof LineEnd.Type

/**
 * A line or arrow between cards (or free points). It sits on the canvas like a card; its own
 * x/y/w/h are only the box around it when it was last saved (ends attached to cards move with them).
 */
export const LineContent = Schema.Struct({
  from: LineEnd,
  to: LineEnd,
  /** How far the middle of the line sits off the straight path, px (+ = left of from→to, 0 = straight). */
  bend: Schema.Finite,
  arrowStart: Schema.Boolean,
  arrowEnd: Schema.Boolean,
  dashed: Schema.Boolean,
  label: Schema.String.check(Schema.isMaxLength(LINE_LABEL_MAX))
})

/** What a ref card can point at (phase 2 D1). */
export const REF_KINDS = ['issue', 'doc', 'idea'] as const
export type RefKind = typeof REF_KINDS[number]

/**
 * A card pointing at an issue, a document or an idea of the workspace, by id (an issue's id, not
 * its identifier, so a team move keeps the link). Nothing of the target is copied: it is
 * resolved when the board is read.
 */
export const RefContent = Schema.Struct({
  kind: Schema.Literals(REF_KINDS),
  targetId: Schema.String.check(Schema.isMaxLength(REF_TARGET_ID_MAX))
})

export const contentSchemas = {
  note: NoteContent,
  board: BoardContent,
  column: ColumnContent,
  todo: TodoContent,
  line: LineContent,
  ref: RefContent
} as const

export type CardType = keyof typeof contentSchemas
export const CardType = Schema.Literals(Object.keys(contentSchemas) as [CardType, ...CardType[]])
export const CARD_TYPES = Object.keys(contentSchemas) as ReadonlyArray<CardType>

export type ContentOf<T extends CardType> = (typeof contentSchemas)[T]['Type']

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

/**
 * Placement fields. A card sits either on a board canvas (`columnId: null`, positioned by x/y)
 * or inside a column (`columnId` set, ordered by `order`). `boardId` is always the board the
 * card lives on (for column children: the column's board). Only a top-level board has
 * `boardId: null`.
 */
const placementFields = {
  boardId: Schema.NullOr(CardId),
  columnId: Schema.NullOr(CardId),
  order: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  w: Schema.Finite,
  h: Schema.Finite,
  z: Schema.Finite,
  color: Schema.NullOr(CardColor)
}

const cardOf = <T extends CardType>(type: T) =>
  Schema.Struct({
    id: CardId,
    type: Schema.Literal(type),
    ...placementFields,
    content: contentSchemas[type] as (typeof contentSchemas)[T],
    rev: Schema.Int,
    createdAt: Schema.Number,
    updatedAt: Schema.Number,
    /** Set when this card itself was put in the trash (its origin is its placement fields). */
    deletedAt: Schema.NullOr(Schema.Number)
  })

export const NoteCard = cardOf('note')
export const BoardCard = cardOf('board')
export const ColumnCard = cardOf('column')
export const TodoCard = cardOf('todo')
export const LineCard = cardOf('line')
export const RefCard = cardOf('ref')

export const Card = Schema.Union([NoteCard, BoardCard, ColumnCard, TodoCard, LineCard, RefCard])
export type Card = typeof Card.Type
export type CardOf<T extends CardType> = Extract<Card, { readonly type: T }>

/**
 * The client-supplied shape of a new card (server fields are filled in by `applyOps`). A new
 * card always names its board: top-level boards are made only by the create-board endpoint.
 */
const newCardOf = <T extends CardType>(type: T) =>
  Schema.Struct({
    id: CardId,
    type: Schema.Literal(type),
    ...placementFields,
    boardId: CardId,
    content: contentSchemas[type] as (typeof contentSchemas)[T]
  })

export const NewCard = Schema.Union([
  newCardOf('note'),
  newCardOf('board'),
  newCardOf('column'),
  newCardOf('todo'),
  newCardOf('line'),
  newCardOf('ref')
])
export type NewCard = typeof NewCard.Type

/** Plain text used for search and MCP excerpts. */
export const plainTextOf = (card: Card): string => {
  switch (card.type) {
    case 'note':
      return card.content.text
    case 'board':
    case 'column':
      return card.content.title
    case 'todo':
      return [card.content.title, ...card.content.items.map(i => i.text)].filter(Boolean).join('\n')
    case 'line':
      return card.content.label
    case 'ref':
      return ''
  }
}
