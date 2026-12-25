import type { Card, CardOf, RefKind } from '#layers/boards/shared/card'
import type { LiveChange } from '#layers/core/shared/realtime'
import type { ResolvedRef, RefTarget } from '#layers/boards/shared/refs'

/** What a ref card shows (phase 2 S8). `to` is where it opens; null when there's nothing to open. */
export interface RefDisplay {
  readonly icon: string
  readonly kindLabel: string
  readonly label: string
  readonly detail: string | null
  readonly to: string | null
  readonly state: 'loading' | 'found' | 'missing'
}

export const REF_KIND_LOOK: Record<RefKind, { readonly icon: string, readonly label: string }> = {
  issue: { icon: 'i-lucide-circle-dot', label: 'Issue' },
  doc: { icon: 'i-lucide-file-text', label: 'Document' },
  idea: { icon: 'i-lucide-lightbulb', label: 'Idea' }
}

/** Where a found target opens. An issue's label starts with its identifier (`ENG-12 Title`, D4). */
const pathOf = (slug: string, kind: RefKind, targetId: string, label: string) => {
  switch (kind) {
    case 'issue': return `/${slug}/issue/${label.split(' ')[0]}`
    case 'doc': return `/${slug}/doc/${targetId}`
    case 'idea': return `/${slug}/ideas/${targetId}`
  }
}

/** The card's look for its target: `undefined` while the refs are loading. */
export function refDisplay(slug: string, content: CardOf<'ref'>['content'], resolved: ResolvedRef | undefined): RefDisplay {
  const look = REF_KIND_LOOK[content.kind]
  if (resolved === undefined) {
    return { icon: look.icon, kindLabel: look.label, label: look.label, detail: null, to: null, state: 'loading' }
  }
  if (!resolved.found) {
    return { icon: look.icon, kindLabel: look.label, label: 'Not available', detail: null, to: null, state: 'missing' }
  }
  return { icon: look.icon, kindLabel: look.label, label: resolved.label, detail: resolved.detail || null, to: pathOf(slug, content.kind, content.targetId, resolved.label), state: 'found' }
}

/** Each ref target on these cards once, sorted, so the refs query key doesn't move with card order. */
export function refTargetsOf(cards: ReadonlyArray<Card>): RefTarget[] {
  const unique = new Map<string, RefTarget>()
  for (const card of cards) {
    if (card.type === 'ref' && card.content.targetId) {
      unique.set(`${card.content.kind}:${card.content.targetId}`, { kind: card.content.kind, targetId: card.content.targetId })
    }
  }
  return [...unique.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, target]) => target)
}

/** The key a resolved ref is found by. */
export const refKeyOf = (target: RefTarget) => `${target.kind}:${target.targetId}`

/** Live changes that can change what a ref card shows (D12): its issue, document or idea. */
export const refsStaleOn = (scope: LiveChange['scope']) => scope === 'issue' || scope === 'docs' || scope === 'ideas'
