import type { CardId } from '#layers/boards/shared/ids'
import { intersects, type Rect } from './geometry'

/** Ids of the items whose rect intersects the marquee. */
export const marqueeSelect = (items: ReadonlyArray<{ id: CardId, rect: Rect }>, marquee: Rect): Set<CardId> =>
  new Set(items.filter(i => intersects(i.rect, marquee)).map(i => i.id))

export const toggle = (selection: ReadonlySet<CardId>, id: CardId): Set<CardId> => {
  const next = new Set(selection)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export const union = (a: ReadonlySet<CardId>, b: ReadonlySet<CardId>): Set<CardId> => new Set([...a, ...b])
