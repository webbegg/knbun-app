import type { MemberRole } from '#layers/workspace/shared/domain'
import type { IdeaState } from '#layers/ideas/shared/ideas'

// Who may do what in the Ideas view (M4 D5). The server decides; this only hides what would be refused.

/** Deciding proposals, evaluating and answering are for owners and admins. */
export const canDecide = (role: MemberRole | undefined): boolean => role === 'owner' || role === 'admin'

/** Owners, admins and the idea's capturer may delete it. */
export const canDeleteIdea = (role: MemberRole | undefined, createdById: string | null, userId: string | undefined): boolean =>
  canDecide(role) || (userId !== undefined && createdById !== null && createdById === userId)

export interface IdeaActions { evaluate: boolean, evaluateAgain: boolean, answer: boolean }

/** The evaluation actions an idea offers: "Evaluate now" when new, "Evaluate again" when resolved or archived, an answer while its session awaits one. */
export function ideaActions(state: IdeaState, awaitingAnswer: boolean, role: MemberRole | undefined): IdeaActions {
  const manage = canDecide(role)
  return {
    evaluate: manage && state === 'new',
    evaluateAgain: manage && (state === 'resolved' || state === 'archived'),
    answer: manage && state === 'evaluating' && awaitingAnswer
  }
}
