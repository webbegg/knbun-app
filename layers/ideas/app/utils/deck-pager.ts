// The deck's pager state (M4 S8, D17): which card is open, `2 / 5`, and arrivals while reading.
// A pure reducer over proposal ids in deck order (`deckOrder`'s output), so the view just feeds it.

export interface DeckState {
  /** Every card, in deck order, as of the last sync. */
  ids: string[]
  /** The card being read; null when the deck is empty. */
  currentId: string | null
  /** Cards that arrived while another was being read and have not been seen yet. */
  newIds: string[]
}

export type DeckAction
  = | { type: 'sync', ids: readonly string[] } // the deck's current content, in order
    | { type: 'next' }
    | { type: 'prev' }
    | { type: 'seen' } // the person dismissed the "N new" badge
    | { type: 'showNew' } // jump to the first new card

export const emptyDeck = (): DeckState => ({ ids: [], currentId: null, newIds: [] })

/**
 * The card to show when `currentId` left the deck: the one that followed it, else the one before it,
 * else the first. "Followed" is judged in the old order, so an arrival never jumps the queue.
 */
function successor(oldIds: readonly string[], currentId: string, ids: ReadonlySet<string>, fallback: string | null): string | null {
  const at = oldIds.indexOf(currentId)
  const after = oldIds.slice(at + 1).find(id => ids.has(id))
  if (after !== undefined) return after
  const before = oldIds.slice(0, Math.max(at, 0)).reverse().find(id => ids.has(id))
  return before ?? fallback
}

const dropNew = (state: DeckState, id: string | null): string[] => state.newIds.filter(n => n !== id)

function sync(state: DeckState, list: readonly string[]): DeckState {
  const ids = [...list]
  const present = new Set(ids)
  const known = new Set(state.ids)

  // Nothing was being read: the first card opens, and nothing counts as new.
  if (state.currentId === null) return { ids, currentId: ids[0] ?? null, newIds: [] }

  // A card that arrives while one is being read never replaces it: it adds to the new count.
  const arrivals = ids.filter(id => !known.has(id))
  let currentId: string | null = state.currentId
  if (!present.has(state.currentId)) currentId = successor(state.ids, state.currentId, present, ids[0] ?? null)

  const newIds = [...state.newIds, ...arrivals].filter((id, at, all) => present.has(id) && all.indexOf(id) === at && id !== currentId)
  return { ids, currentId, newIds }
}

function move(state: DeckState, step: 1 | -1): DeckState {
  const at = state.currentId === null ? -1 : state.ids.indexOf(state.currentId)
  const target = state.ids[at + step]
  if (at === -1 || target === undefined) return state
  return { ...state, currentId: target, newIds: dropNew(state, target) }
}

export function deckReducer(state: DeckState, action: DeckAction): DeckState {
  switch (action.type) {
    case 'sync': return sync(state, action.ids)
    case 'next': return move(state, 1)
    case 'prev': return move(state, -1)
    case 'seen': return state.newIds.length ? { ...state, newIds: [] } : state
    case 'showNew': {
      const first = state.ids.find(id => state.newIds.includes(id))
      return first === undefined ? state : { ...state, currentId: first, newIds: dropNew(state, first) }
    }
  }
}

export interface Pager {
  /** 1-based position of the current card; 0 for an empty deck. */
  position: number
  total: number
  /** `2 / 5`; empty for an empty deck. */
  label: string
  hasPrev: boolean
  hasNext: boolean
  /** The "N new" badge. */
  newCount: number
}

export function pagerOf(state: DeckState): Pager {
  const total = state.ids.length
  const at = state.currentId === null ? -1 : state.ids.indexOf(state.currentId)
  const position = at + 1
  return {
    position,
    total,
    label: position === 0 ? '' : `${position} / ${total}`,
    hasPrev: at > 0,
    hasNext: at >= 0 && at < total - 1,
    newCount: state.newIds.length
  }
}
