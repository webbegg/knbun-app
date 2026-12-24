/** Counts a project's top-level boards (the boards list endpoint filtered by project). */
export type CountProjectBoards = (slug: string, projectId: string) => Promise<number>

/**
 * The sentence for the project delete confirmation (S6): the project's boards, and everything
 * on them, go with it (the delete cascades in SQL). Null when it has none.
 */
export const boardsDeleteWarning = (count: CountProjectBoards) => async (slug: string, projectId: string): Promise<string | null> => {
  const n = await count(slug, projectId)
  if (n === 0) return null
  return n === 1 ? 'Its board is deleted with it, with everything on it.' : `Its ${n} boards are deleted with it, with everything on them.`
}
