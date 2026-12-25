import { plainTextOf } from './card'
import type { Card, CardOf, LineEnd } from './card'
import { byOrder } from './order'
import type { ResolvedRef } from './refs'

/** Characters of read_board's answer (phase 2 S4). */
export const BOARD_MARKDOWN_MAX = 30_000
/** Shown where a card too long for the room left is cut, and the least of it worth showing. */
const CARD_CUT = '… (card cut)'
const CARD_CUT_MIN = 200
/** Characters of a line end's name. */
const END_MAX = 60

/** A board as the board view gives it: the board, its breadcrumb and its live cards. */
export interface BoardForMarkdown {
  readonly board: CardOf<'board'>
  readonly path: ReadonlyArray<CardOf<'board'>>
  readonly cards: ReadonlyArray<Card>
}

const refKey = (kind: string, id: string) => `${kind}:${id}`

const byPosition = (a: Card, b: Card) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1)

const firstLine = (text: string) => text.split('\n').map(l => l.trim()).find(Boolean) ?? ''
const cut = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text

/**
 * The board as Markdown for an agent (D6): the board and its path, then columns left to right
 * with their cards by order key, then the other cards top to bottom and left to right, then the
 * lines. At most `max` characters, cut at a line with a note saying how much is left out.
 * `wrap` (the agent's untrusted-data section) is applied to the answer and counted in `max`:
 * while it grows the text past the limit, the board is cut shorter by the excess.
 */
export function boardMarkdown(view: BoardForMarkdown, refs: ReadonlyArray<ResolvedRef>, max = BOARD_MARKDOWN_MAX, wrap: (text: string) => string = text => text): string {
  let room = max
  let answer = wrap(renderWithin(view, refs, room, max))
  while (answer.length > max && room > 0) {
    room = Math.max(0, room - (answer.length - max))
    answer = wrap(renderWithin(view, refs, room, max))
  }
  return answer
}

/** The board as Markdown in at most `max` characters; the cut note names `limit`. */
function renderWithin(view: BoardForMarkdown, refs: ReadonlyArray<ResolvedRef>, max: number, limit: number): string {
  const resolved = new Map(refs.map(r => [refKey(r.kind, r.targetId), r]))
  const byId = new Map(view.cards.map(c => [c.id, c]))

  const refText = (c: CardOf<'ref'>) => {
    const r = resolved.get(refKey(c.content.kind, c.content.targetId))
    if (!r || !r.found) {
      return `[${c.content.kind}] Not available`
    }
    if (c.content.kind === 'issue') {
      const space = r.label.indexOf(' ')
      const [identifier, title] = space < 0 ? [r.label, ''] : [r.label.slice(0, space), r.label.slice(space + 1)]
      return `[issue ${identifier}] ${title} (${r.detail}; issue id: ${c.content.targetId})`
    }
    return `[${c.content.kind}] ${r.label} (${r.detail}; ${c.content.kind} id: ${c.content.targetId})`
  }

  /** One card's block (a card in a column too). */
  const block = (c: Card): string => {
    switch (c.type) {
      case 'note':
        return `### Note (card id: ${c.id})\n${c.content.markdown.trim()}`
      case 'todo':
        return [`### To-do: ${c.content.title || '(untitled)'} (card id: ${c.id})`, ...c.content.items.map(i => `- [${i.done ? 'x' : ' '}] ${i.text}`)].join('\n')
      case 'board':
        return `- [board] ${c.content.title} (board id: ${c.id}; read it with read_board)`
      case 'ref':
        return `- ${refText(c)} (card id: ${c.id})`
      case 'column':
      case 'line':
        return ''
    }
  }

  const endName = (end: LineEnd) => {
    if (end._tag === 'point') {
      return '(point)'
    }
    const c = byId.get(end.id)
    if (!c) {
      return '(card not on this board)'
    }
    if (c.type === 'ref') {
      const r = resolved.get(refKey(c.content.kind, c.content.targetId))
      return r?.found ? cut(r.label, END_MAX) : `(${c.content.kind}, not available)`
    }
    const text = firstLine(plainTextOf(c))
    return text ? cut(text, END_MAX) : `(untitled ${c.type})`
  }
  const arrow = (l: CardOf<'line'>) => l.content.arrowStart && l.content.arrowEnd ? '↔' : l.content.arrowEnd ? '→' : l.content.arrowStart ? '←' : '—'

  const onCanvas = view.cards.filter(c => c.columnId === null)
  const columns = onCanvas.filter((c): c is CardOf<'column'> => c.type === 'column').sort((a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1))
  const loose = onCanvas.filter(c => c.type !== 'column' && c.type !== 'line').sort(byPosition)
  const lines = onCanvas.filter((c): c is CardOf<'line'> => c.type === 'line').sort(byPosition)

  /** Blocks in reading order, each with how many cards it stands for. */
  const parts: Array<{ text: string, cards: number }> = [
    { text: `# ${view.board.content.title} (board id: ${view.board.id})\nPath: ${view.path.map(b => b.content.title).join(' / ')}`, cards: 0 }
  ]
  for (const column of columns) {
    parts.push({ text: `## Column: ${column.content.title || '(untitled)'} (card id: ${column.id})`, cards: 1 })
    for (const child of view.cards.filter(c => c.columnId === column.id).sort(byOrder)) {
      parts.push({ text: block(child), cards: 1 })
    }
  }
  if (loose.length > 0 && columns.length > 0) {
    parts.push({ text: '## On the board', cards: 0 })
  }
  for (const c of loose) {
    parts.push({ text: block(c), cards: 1 })
  }
  if (lines.length > 0) {
    parts.push({ text: '## Lines', cards: 0 })
    for (const l of lines) {
      parts.push({ text: `- ${endName(l.content.from)} ${arrow(l)} ${endName(l.content.to)}${l.content.label ? ` (${l.content.label})` : ''}`, cards: 1 })
    }
  }

  const total = parts.reduce((sum, p) => sum + p.cards, 0)
  const full = parts.map(p => p.text).join('\n\n')
  if (full.length <= max) {
    return full
  }
  // Room for the note at the end, whatever the numbers in it.
  const note = (left: number) => `\n… Board cut at ${limit} characters: ${left} more cards. Use search_cards to find the rest.`
  const room = max - note(total).length
  let text = ''
  let shown = 0
  for (const p of parts) {
    const next = text === '' ? p.text : `${text}\n\n${p.text}`
    if (next.length > room) {
      // A card too long for the room left is shown cut, when enough of it fits to be worth reading.
      const left = room - text.length - 2 - CARD_CUT.length
      if (p.cards > 0 && left >= CARD_CUT_MIN) {
        text = `${text}\n\n${p.text.slice(0, left)}${CARD_CUT}`
        shown += p.cards
      }
      break
    }
    text = next
    shown += p.cards
  }
  return `${text}${note(total - shown)}`
}
