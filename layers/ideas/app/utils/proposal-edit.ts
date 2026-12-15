import type { ProposalKind } from '#layers/ideas/shared/ideas'
import type { ProposalPayload } from '#layers/ideas/shared/proposals'

// Editing a proposal before accepting it (M4 S6, S8): the dialog works on a draft, and only the
// payload fields that changed travel as `edits`.

type Draft = Record<string, unknown>

/** A copy of the payload to edit. An enriched document keeps no stored `baseVersion`: the server keeps the bases. */
export function proposalDraft(kind: ProposalKind, payload: ProposalPayload): Draft {
  const copy = structuredClone(payload) as Draft
  if (kind === 'enrich_project') {
    copy.documents = (copy.documents as Draft[]).map(({ baseVersion: _base, ...document }) => document)
  }
  return copy
}

/** The changed top-level fields of the draft against the payload, or null when nothing changed. */
export function proposalEdits(kind: ProposalKind, payload: ProposalPayload, draft: Draft): Draft | null {
  const original = proposalDraft(kind, payload)
  const changed = Object.entries(draft).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key]))
  return changed.length === 0 ? null : Object.fromEntries(changed)
}
