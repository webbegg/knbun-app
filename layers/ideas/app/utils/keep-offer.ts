import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { KEEP_TEXT_MAX } from '#layers/ideas/shared/ideas'

// "Keep this for future work?" (M4 S10, D20): after an edited accept or a reject with a reason, the
// person may keep one line they wrote as guidance. Nothing is kept without a click.

/** What the keep card asks about: the decided proposal, its project if it has one, and the line to keep. */
export interface KeepOffer {
  ideaId: string
  ideaTitle: string
  proposalId: string
  /** Project scope only applies when the proposal has a project. */
  projectId: string | null
  /** The line: the reject reason, or empty after an edit. */
  text: string
}

type Decided = Pick<IdeaProposal, 'id' | 'kind' | 'state' | 'rejectReason' | 'payload'>

/** The project an `enrich_project` or `create_issues` proposal works in; the other kinds have none. */
function projectOf(proposal: Decided): string | null {
  if (proposal.kind !== 'enrich_project' && proposal.kind !== 'create_issues') return null
  const { projectId } = proposal.payload as unknown as { projectId?: string }
  return typeof projectId === 'string' ? projectId : null
}

/** The offer for a just-decided proposal, or null when it is not keepable (an unedited accept, a reject without a reason). */
export function keepOfferFor(idea: { id: string, title: string }, proposal: Decided): KeepOffer | null {
  const reason = proposal.rejectReason?.trim() ?? ''
  const keepable = proposal.state === 'edited' || (proposal.state === 'rejected' && reason !== '')
  if (!keepable) return null
  return { ideaId: idea.id, ideaTitle: idea.title, proposalId: proposal.id, projectId: projectOf(proposal), text: proposal.state === 'rejected' ? reason : '' }
}

/** How many keep cards a tab remembers across a reload (the newest). */
export const KEEP_OFFERS_MAX = 20

/** A minimal `Storage` (sessionStorage in the browser). */
export type OfferStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The tab's keep cards, per user: another account signing in on the tab never sees them. */
export const keepOffersKey = (userId: string) => `knbun:keep-offers:${userId}`

const isOffer = (value: unknown): value is KeepOffer => {
  const o = value as Record<string, unknown> | null
  return typeof o === 'object' && o !== null && typeof o.ideaId === 'string' && typeof o.ideaTitle === 'string'
    && typeof o.proposalId === 'string' && (o.projectId === null || typeof o.projectId === 'string') && typeof o.text === 'string'
}

/**
 * The keep cards still waiting in this tab (backlog C1): kept in sessionStorage so a reload does
 * not lose them. They are the person's own unsaved choice; nothing becomes guidance without a click.
 */
export function loadKeepOffers(storage: OfferStorage | undefined, userId: string): KeepOffer[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(keepOffersKey(userId)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isOffer).map(({ ideaId, ideaTitle, proposalId, projectId, text }) => ({ ideaId, ideaTitle, proposalId, projectId, text })) : []
  } catch {
    return []
  }
}

/** Stores the newest `KEEP_OFFERS_MAX` cards (none: the key is removed). A refused write keeps them in memory only. */
export function saveKeepOffers(storage: OfferStorage | undefined, userId: string, offers: readonly KeepOffer[]): void {
  try {
    if (offers.length === 0) storage?.removeItem(keepOffersKey(userId))
    else storage?.setItem(keepOffersKey(userId), JSON.stringify(offers.slice(-KEEP_OFFERS_MAX)))
  } catch {
    // Private mode or a full quota: the cards stay for this page only.
  }
}

/** The tab's keep cards and the user they belong to (`null`: not yet restored, or signed out). */
export interface HeldOffers {
  owner: string | null
  offers: KeepOffer[]
}

/**
 * The cards to show for `userId` (review R4-002): the held ones while they are theirs; on the first
 * restore after hydration, their stored cards then those added meanwhile; for another account,
 * only that account's stored cards; signed out, none.
 */
export function keepOffersFor(held: HeldOffers, userId: string | null, storage: OfferStorage | undefined): HeldOffers {
  if (userId === null) return { owner: null, offers: [] }
  if (held.owner === userId) return held
  const stored = loadKeepOffers(storage, userId)
  if (held.owner !== null) return { owner: userId, offers: stored }
  return { owner: userId, offers: [...stored.filter(s => !held.offers.some(o => o.proposalId === s.proposalId)), ...held.offers] }
}

export interface KeepButtons {
  /** `null`: no project button (no project, or one the person cannot see). Otherwise whether it can be clicked. */
  project: boolean | null
  workspace: boolean
  projectLabel: string | null
}

/** The buttons of the keep card: the keep buttons are disabled while the line is empty (or too long). */
export function keepButtons(input: { text: string, projectId: string | null, projectName: string | null }): KeepButtons {
  const text = input.text.trim()
  const ready = text.length > 0 && text.length <= KEEP_TEXT_MAX
  const hasProject = input.projectId !== null && input.projectName !== null
  return { project: hasProject ? ready : null, workspace: ready, projectLabel: hasProject ? `Keep for ${input.projectName}` : null }
}
