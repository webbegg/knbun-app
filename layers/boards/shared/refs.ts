import { Schema } from 'effect'
import { REF_KINDS } from './card'
import type { RefKind } from './card'
import { REF_TARGET_ID_MAX } from './limits'

/** Targets per `refs` call (phase 2 D4). */
export const REF_TARGETS_MAX = 100
/** Characters of a ref-search query. */
export const REF_QUERY_MAX = 100
/** Hits a ref-search answers. */
export const REF_SEARCH_LIMIT = 20

/** What a ref card points at. */
export interface RefTarget { readonly kind: RefKind, readonly targetId: string }

const Kind = Schema.Literals(REF_KINDS)

/** A target as the viewer sees it: found with its label and detail, or not (gone, trashed, or not theirs to see). */
export const ResolvedRef = Schema.Union([
  Schema.Struct({ kind: Kind, targetId: Schema.String, found: Schema.Literal(true), label: Schema.String, detail: Schema.String }),
  Schema.Struct({ kind: Kind, targetId: Schema.String, found: Schema.Literal(false) })
])
export type ResolvedRef = typeof ResolvedRef.Type
export const ResolvedRefs = Schema.mutable(Schema.Array(ResolvedRef))

/** Something a ref card can point at, found by ref-search. Issue labels are `ENG-12 Title`. */
export const RefSearchHit = Schema.Struct({ kind: Kind, id: Schema.String, label: Schema.String, detail: Schema.String })
export type RefSearchHit = typeof RefSearchHit.Type
export const RefSearchHits = Schema.mutable(Schema.Array(RefSearchHit))

const isKind = (value: string): value is RefKind => (REF_KINDS as ReadonlyArray<string>).includes(value)

/**
 * `kind:targetId` pairs, comma-separated, 1 to REF_TARGETS_MAX of them; null when the list is
 * empty, too long or has a malformed pair.
 */
export function parseRefTargets(raw: string): RefTarget[] | null {
  const parts = raw.split(',')
  if (raw === '' || parts.length > REF_TARGETS_MAX) {
    return null
  }
  const targets: RefTarget[] = []
  for (const part of parts) {
    const colon = part.indexOf(':')
    const kind = part.slice(0, colon)
    const targetId = part.slice(colon + 1)
    if (colon < 1 || !isKind(kind) || targetId === '' || targetId.length > REF_TARGET_ID_MAX) {
      return null
    }
    targets.push({ kind, targetId })
  }
  return targets
}

/** The `targets` query value for these targets. */
export const formatRefTargets = (targets: ReadonlyArray<RefTarget>) => targets.map(t => `${t.kind}:${t.targetId}`).join(',')
