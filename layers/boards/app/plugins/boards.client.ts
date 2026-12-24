import { boardKeys } from '#layers/boards/app/composables/useBoards'
import { boardsToRefresh, type BoardsStaleness } from '#layers/boards/app/utils/board-refresh'
import { openBoardSyncs } from '#layers/boards/app/utils/sync-registry'
import { registerLiveHandler } from '#layers/core/app/utils/live'

/**
 * Keeps boards data live (D9): other tabs' batches refetch the lists and the open boards they
 * touch; a resync or a workspace change (a project deleted with its boards) refetches it all.
 */
export default defineNuxtPlugin({
  name: 'boards:setup',
  setup() {
    const queryCache = useQueryCache()
    const refresh = (change: BoardsStaleness, slug: string) => {
      const plan = boardsToRefresh(change, openBoardSyncs())
      if (plan.lists) void queryCache.invalidateQueries({ key: boardKeys.lists(slug) })
      for (const boardId of plan.boards) void queryCache.invalidateQueries({ key: boardKeys.view(slug, boardId) })
    }

    // Workspace changes invalidate the whole boards root: the lists and every open board's view.
    registerWorkspaceData('boards', boardKeys.root)
    registerLiveHandler('boards', {
      onChange: (change, slug) => refresh(change, slug),
      onResync: slug => refresh({ scope: 'resync' }, slug)
    })
  }
})
