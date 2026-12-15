import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { AXIS_LEVELS } from '#layers/ideas/shared/ideas'
import type { AxisLevel } from '#layers/ideas/shared/ideas'

// The order of the Ideas deck (M4 S8, D16, D17): one list of pending proposals across all ideas.

/** What the deck needs to know about a proposal's idea. */
export interface DeckIdea {
  id: string
  title: string
  /** The idea's current round: only proposals of this round reach the deck (D22). */
  round: number
  /** The idea's evaluation session is waiting for the owner's answer. */
  awaitingInput: boolean
}

export interface DeckEntry { idea: DeckIdea, proposal: IdeaProposal }

/** high > medium > low. */
const levelRank = (level: AxisLevel): number => AXIS_LEVELS.indexOf(level)

/** Whether a proposal belongs on the deck at all. */
function isOnDeck({ idea, proposal }: DeckEntry): boolean {
  return proposal.state === 'pending' && proposal.round === idea.round
  // S9 adds `&& !proposal.aside` here (put aside leaves the deck for the Aside tray). Not implemented yet.
}

/**
 * The current-round pending proposals, in the order they are read: ideas whose session awaits input
 * first (yes before no), then Evidence level descending, then Fit level descending, then oldest
 * `createdAt` first. Ties fall back to the proposal id so the order never shuffles. The input is
 * left alone.
 */
export function deckOrder<T extends DeckEntry>(entries: readonly T[]): T[] {
  return entries.filter(isOnDeck).sort((a, b) =>
    Number(b.idea.awaitingInput) - Number(a.idea.awaitingInput)
    || levelRank(b.proposal.axes.evidence.level) - levelRank(a.proposal.axes.evidence.level)
    || levelRank(b.proposal.axes.fit.level) - levelRank(a.proposal.axes.fit.level)
    || a.proposal.createdAt - b.proposal.createdAt
    || (a.proposal.id < b.proposal.id ? -1 : a.proposal.id > b.proposal.id ? 1 : 0)
  )
}
