import type { CardType } from '#layers/boards/shared/card'

// design: card swatches are user-chosen data stored on the card, like label colors
const SWATCHES = '#ef4444 #f97316 #eab308 #22c55e #3b82f6 #a855f7 #78716c'.split(' ')
const SWATCH_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Gray']

/** Card colors (Milanote-style swatches). `null` = default. */
export const CARD_COLORS: ReadonlyArray<{ readonly name: string, readonly value: string | null }> = [
  { name: 'Default', value: null },
  ...SWATCHES.map((value, i) => ({ name: SWATCH_NAMES[i]!, value }))
]

/** Types drawn without the white card chrome. */
export const CHROMELESS: ReadonlySet<CardType> = new Set<CardType>(['board', 'column'])

/** Types with a width resize handle. */
export const RESIZABLE: ReadonlySet<CardType> = new Set<CardType>(['note', 'column', 'todo', 'ref'])

/** The drag data type of a tool rail item dropped on the canvas (its value is the card type). */
export const CARD_DRAG_TYPE = 'application/x-knbun-board-card'
