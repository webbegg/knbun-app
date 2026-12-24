/** What can make boards data stale in this tab: another tab's batch, a missed stretch of the stream, a workspace change (a project deleted with its boards). */
export type BoardsStaleness
  = | { readonly scope: 'boards', readonly boardIds: ReadonlyArray<string> }
    | { readonly scope: 'resync' }
    | { readonly scope: 'workspace' }

/** A board open in this tab and the ids of the boards above it (its breadcrumb). */
export interface OpenBoard {
  readonly boardId: string
  readonly path: ReadonlyArray<string>
}

/**
 * What to refetch (D9): the boards lists on anything (they are small), an open board when the
 * change names it or a board in its path, every open board after a resync or a workspace change.
 */
export const boardsToRefresh = (change: BoardsStaleness, open: ReadonlyArray<OpenBoard>): { lists: boolean, boards: string[] } => {
  if (change.scope !== 'boards') {
    return { lists: true, boards: open.map(b => b.boardId) }
  }
  const named = new Set(change.boardIds)
  return {
    lists: true,
    boards: open.filter(b => named.has(b.boardId) || b.path.some(id => named.has(id))).map(b => b.boardId)
  }
}
