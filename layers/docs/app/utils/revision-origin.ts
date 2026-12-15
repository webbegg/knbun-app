import type { DocRevisionIdea } from '#layers/docs/shared/domain'

/** Where a revision came from, for the history: "from idea <title>" linking to the idea, or null for a person's own edit (M4 S1, S8). */
export function revisionOrigin(slug: string, idea: DocRevisionIdea | null): { label: string, to: string } | null {
  return idea === null ? null : { label: `from idea ${idea.title}`, to: `/${slug}/ideas?idea=${encodeURIComponent(idea.id)}` }
}
