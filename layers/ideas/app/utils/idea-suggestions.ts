import type { MemberRole } from '#layers/workspace/shared/domain'
import type { IdeaSuggestion } from '#layers/ideas/shared/domain'
import { canDecide } from './idea-rights'

// "Related archived ideas" on the project page (M4 S11). The server decides; this only hides what would be refused.

/** Reopen (it starts an agent run) and Dismiss (it hides the suggestion for everyone) are for owners and admins. */
export function suggestionActions(role: MemberRole | undefined): { reopen: boolean, dismiss: boolean } {
  return { reopen: canDecide(role), dismiss: canDecide(role) }
}

/** The line under a suggestion's title: the research's answer, else why the idea was archived. */
export const suggestionLine = (suggestion: Pick<IdeaSuggestion, 'answer' | 'archivedReason'>): string | null =>
  suggestion.answer ?? suggestion.archivedReason
