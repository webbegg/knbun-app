import type { MemberRole } from '#layers/workspace/shared/domain'
import type { IdeaSuggestion } from '#layers/ideas/shared/domain'
import { canDecide } from './idea-rights'

// "Related archived ideas" on the project page (M4 S11). The server decides; this only hides what would be refused.

/** Reopen is for owners and admins (it starts an agent run); dismissing is for any member who sees the project. */
export function suggestionActions(role: MemberRole | undefined): { reopen: boolean, dismiss: boolean } {
  return { reopen: canDecide(role), dismiss: role !== undefined }
}

/** The line under a suggestion's title: the research's answer, else why the idea was archived. */
export const suggestionLine = (suggestion: Pick<IdeaSuggestion, 'answer' | 'archivedReason'>): string | null =>
  suggestion.answer ?? suggestion.archivedReason
