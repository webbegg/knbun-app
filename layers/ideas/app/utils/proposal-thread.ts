import type { AsideDraft, IdeaProposal, ProposalMessage, ProposalVersion } from '#layers/ideas/shared/domain'
import type { ProposalKind } from '#layers/ideas/shared/ideas'

// A proposal's reply thread and put-aside draft (M4 S9). Pure: the card only places it.

export interface ThreadState {
  /** A reply run is revising this proposal. */
  running: boolean
  /** A reply run is going on this idea: the server refuses every decision on it meanwhile. */
  locked: boolean
}

export function threadState(idea: { replyingProposalId: string | null }, proposalId: string): ThreadState {
  return { running: idea.replyingProposalId === proposalId, locked: idea.replyingProposalId !== null }
}

type Open = Pick<IdeaProposal, 'state' | 'aside'>

/** Owners and admins may reply to a pending proposal in the deck, while no reply run is going. */
export const canReply = (proposal: Open, canDecide: boolean, thread: ThreadState): boolean =>
  canDecide && proposal.state === 'pending' && !proposal.aside && !thread.locked

/** "Revised after your reply" with the version before it (D19), or null if the proposal was never revised. */
export function revisionOf(proposal: Pick<IdeaProposal, 'revisedAt' | 'previous'>): { label: string, previous: ProposalVersion } | null {
  return proposal.revisedAt !== null && proposal.previous !== null
    ? { label: 'Revised after your reply', previous: proposal.previous }
    : null
}

/** Who wrote a message: the agent is "knbun". */
export function authorLabel(message: Pick<ProposalMessage, 'authorKind' | 'author'>): string {
  if (message.authorKind === 'agent') return 'knbun'
  return message.author?.name ?? 'Someone'
}

/** The body of `PUT …/aside`: the reply and edits the person had begun, if any. */
export function asideRequest(reply: string, edits: Record<string, unknown> | null): { draft?: AsideDraft } {
  const text = reply.trim()
  if (text === '' && edits === null) return {}
  return { draft: { ...text !== '' && { reply: text }, ...edits !== null && { edits } } }
}

/** What to put back in the card when a proposal returns from the tray. */
export function restoredDraft(draft: AsideDraft | null): { reply: string, edits: Record<string, unknown> | null } {
  return { reply: draft?.reply ?? '', edits: draft?.edits ?? null }
}

/** The lines that say what a stored version proposed, for "Previous version". */
export function versionSummary(kind: ProposalKind, payload: ProposalVersion['payload']): string[] {
  const body = payload as unknown as Record<string, unknown>
  switch (kind) {
    case 'discard': return [`Reason: ${String(body.reason ?? '')}`]
    case 'new_project': return [`Project: ${String(body.name ?? '')}`]
    case 'create_issues': return ((body.issues ?? []) as { title: string }[]).map(issue => `Issue: ${issue.title}`)
    case 'enrich_project': return ((body.documents ?? []) as { title: string }[]).map(document => `Document: ${document.title}`)
  }
}
