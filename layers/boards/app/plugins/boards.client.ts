import { defineAsyncComponent } from 'vue'
import { boardKeys } from '#layers/boards/app/composables/useBoards'
import { BOARDS_PROJECT_SECTION_ORDER, BOARDS_SIDEBAR_LINK, boardCommands } from '#layers/boards/app/utils/board-commands'
import { boardsDeleteWarning } from '#layers/boards/app/utils/board-project-extensions'
import { registerProjectDeleteWarning, registerProjectSection } from '#layers/workspace/app/utils/project-extensions'
import { boardsToRefresh, type BoardsStaleness } from '#layers/boards/app/utils/board-refresh'
import { openBoardSyncs } from '#layers/boards/app/utils/sync-registry'
import { registerIssueChangeListener, registerLiveHandler, registerLiveListener } from '#layers/core/app/utils/live'
import type { LiveChange } from '#layers/core/shared/realtime'
import { refsStaleOn } from '#layers/boards/app/utils/ref-display'

/**
 * Puts Boards in the sidebar, the command palette and the project page (S7), and keeps boards
 * data live (D9): other tabs' batches refetch the lists and the open boards they touch; a
 * resync or a workspace change (a project deleted with its boards) refetches it all.
 */
export default defineNuxtPlugin({
  name: 'boards:setup',
  setup() {
    const route = useRoute()
    const api = useApiClient()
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
    // Ref cards show their issue, document or idea live (phase 2 D12); workspace changes reach
    // them through the boards root above. docs and ideas keep their own handlers: these listen.
    const refsStale = (scope: LiveChange['scope'], slug: string) => {
      if (refsStaleOn(scope)) void queryCache.invalidateQueries({ key: boardKeys.refsAll(slug) })
    }
    const refsResync = (slug: string) => void queryCache.invalidateQueries({ key: boardKeys.refsAll(slug) })
    registerIssueChangeListener('boards', { onChange: (_, slug) => refsStale('issue', slug), onResync: refsResync })
    registerLiveListener('boards-refs', 'docs', { onChange: (change, slug) => refsStale(change.scope, slug), onResync: refsResync })
    registerLiveListener('boards-refs', 'ideas', { onChange: (change, slug) => refsStale(change.scope, slug) })
    registerSidebarLink(BOARDS_SIDEBAR_LINK)
    registerProjectSection({ id: 'boards', order: BOARDS_PROJECT_SECTION_ORDER, component: defineAsyncComponent(() => import('../components/BoardProjectSection.vue')) })
    registerProjectDeleteWarning('boards', boardsDeleteWarning(async (slug, projectId) =>
      (await api.boards.list({ params: { slug }, query: { projectId } })).length))
    registerCommands('boards:navigation', () => boardCommands(route.params.workspace))
  }
})
