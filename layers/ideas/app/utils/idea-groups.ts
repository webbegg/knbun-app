import type { IdeaSummary } from '#layers/ideas/shared/domain'

// The groups of the Ideas view (M4 S8), in the order they are shown.

export type IdeaGroupKey = 'needsAnswer' | 'evaluating' | 'new' | 'proposed' | 'resolved' | 'archived'

export const IDEA_GROUPS: readonly { key: IdeaGroupKey, label: string, icon: string }[] = [
  { key: 'needsAnswer', label: 'Needs your answer', icon: 'i-lucide-message-circle-question' },
  { key: 'evaluating', label: 'Evaluating', icon: 'i-lucide-loader-circle' },
  { key: 'new', label: 'New', icon: 'i-lucide-lightbulb' },
  { key: 'proposed', label: 'Proposed', icon: 'i-lucide-inbox' },
  { key: 'resolved', label: 'Resolved', icon: 'i-lucide-circle-check' },
  { key: 'archived', label: 'Archived', icon: 'i-lucide-archive' }
]

export interface IdeaGroup { key: IdeaGroupKey, label: string, icon: string, ideas: IdeaSummary[] }

/**
 * The ideas by group, empty groups left out, each keeping the order it came in (newest first).
 * An evaluating idea whose session awaits the owner's answer (`awaiting`, by id) is under
 * Needs your answer instead of Evaluating; the flag means nothing for any other state.
 */
export function groupIdeas(ideas: readonly IdeaSummary[], awaiting: ReadonlySet<string>): IdeaGroup[] {
  const keyOf = (idea: IdeaSummary): IdeaGroupKey => idea.state === 'evaluating' && awaiting.has(idea.id) ? 'needsAnswer' : idea.state
  return IDEA_GROUPS
    .map(group => ({ ...group, ideas: ideas.filter(idea => keyOf(idea) === group.key) }))
    .filter(group => group.ideas.length > 0)
}
