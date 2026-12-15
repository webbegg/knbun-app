import type { IdeaDetail, IdeaProposal } from '#layers/ideas/shared/domain'
import type { ProposalKind, ReferenceKind } from '#layers/ideas/shared/ideas'
import { asideOrder, deckOrder } from './deck-order'
import type { DeckEntry } from './deck-order'

// How ideas, references and proposals are shown (M4 S8). Pure: the components only place it.

export const REFERENCE_ICONS: Record<ReferenceKind, string> = {
  video: 'i-lucide-video',
  podcast: 'i-lucide-podcast',
  article: 'i-lucide-newspaper',
  repo: 'i-lucide-git-branch',
  other: 'i-lucide-link'
}

export const REFERENCE_KIND_LABELS: Record<ReferenceKind, string> = { video: 'Video', podcast: 'Podcast', article: 'Article', repo: 'Repository', other: 'Link' }

export const PROPOSAL_KIND_DISPLAY: Record<ProposalKind, { label: string, icon: string }> = {
  enrich_project: { label: 'Update a project', icon: 'i-lucide-file-pen-line' },
  create_issues: { label: 'Create issues', icon: 'i-lucide-list-plus' },
  new_project: { label: 'Start a project', icon: 'i-lucide-boxes' },
  discard: { label: 'Set aside', icon: 'i-lucide-archive' }
}

/** A position in a video or podcast: `1:23`, or `1:02:03` past an hour. */
export function formatReferenceTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** A session's cost in dollars; under a cent says so. */
export function formatCost(usd: number): string {
  return usd > 0 && usd < 0.005 ? '< $0.01' : `$${usd.toFixed(2)}`
}

export interface EvaluationStatus {
  label: string
  /** A run is going now. */
  running: boolean
  cost: string
}

/**
 * The evaluation session as the idea's panel shows it, or null before any session. An open session
 * of a proposed idea is not working: it waits for a decision (and, later, replies).
 */
export function evaluationStatus(idea: Pick<IdeaDetail, 'state' | 'evaluation'>): EvaluationStatus | null {
  const { evaluation } = idea
  if (evaluation === null) return null
  const cost = formatCost(evaluation.costUsd)
  switch (evaluation.state) {
    case 'pending': return { label: 'Starting', running: true, cost }
    case 'awaitingInput': return { label: 'Waiting for your answer', running: false, cost }
    case 'active': return idea.state === 'evaluating'
      ? { label: 'Working', running: true, cost }
      : { label: 'Open, waiting for your decision', running: false, cost }
    case 'complete': return { label: 'Finished', running: false, cost }
    case 'error':
    case 'stale': return { label: 'Ended', running: false, cost }
  }
}

/** A deck entry plus what its card links to. */
export interface DeckCard extends DeckEntry { researchDoc: IdeaDetail['researchDoc'] }

/** Every proposal of the ideas, with its idea (`deckOrder` keeps the current round's pending ones). */
export function deckEntries(details: readonly IdeaDetail[]): DeckCard[] {
  return details.flatMap(detail => detail.proposals.map(proposal => ({
    idea: { id: detail.id, title: detail.title, round: detail.round, awaitingInput: detail.evaluation?.state === 'awaitingInput', replyingProposalId: detail.replyingProposalId },
    proposal,
    researchDoc: detail.researchDoc
  })))
}

/** The ordered deck of the ideas: current-round pending proposals. */
export const deckOf = (details: readonly IdeaDetail[]): DeckCard[] => deckOrder(deckEntries(details))

/** The Aside tray: current-round pending proposals put aside, with their idea. */
export const asideOf = (details: readonly IdeaDetail[]): DeckCard[] => asideOrder(deckEntries(details))

/** The idea's proposals of its current round, and the earlier rounds' (newest round first). */
export function splitRounds(idea: Pick<IdeaDetail, 'round' | 'proposals'>): { current: IdeaProposal[], earlier: { round: number, proposals: IdeaProposal[] }[] } {
  const current = idea.proposals.filter(p => p.round === idea.round)
  const rounds = [...new Set(idea.proposals.filter(p => p.round !== idea.round).map(p => p.round))].sort((a, b) => b - a)
  return { current, earlier: rounds.map(round => ({ round, proposals: idea.proposals.filter(p => p.round === round) })) }
}

/** The sidebar badge: pending cards on the deck plus ideas waiting for an answer. */
export function attentionCount(details: readonly IdeaDetail[]): number {
  return deckOf(details).length + details.filter(d => d.state === 'evaluating' && d.evaluation?.state === 'awaitingInput').length
}
