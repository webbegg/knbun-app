import type { CommandGroup } from '#layers/ui/app/utils/commands'

export const BOARDS_ICON = 'i-lucide-layout-dashboard'

/** The sidebar link (D12): after Documents (11), before Workbench (12). */
export const BOARDS_SIDEBAR_LINK = { id: 'boards', label: 'Boards', icon: BOARDS_ICON, path: 'boards', order: 11.5 }

/** The project page's Boards section: after Documents (10), before sessions (20). */
export const BOARDS_PROJECT_SECTION_ORDER = 15

/** The palette's Boards group (S7, D12): after Documents, before Ideas; empty outside a workspace. */
export const boardCommands = (slug: unknown): CommandGroup => {
  const to = `/${slug}/boards`
  return {
    id: 'boards',
    label: 'Boards',
    order: 26.5,
    items: typeof slug === 'string' && slug
      ? [
          { id: 'go-boards', label: 'Go to boards', icon: BOARDS_ICON, shortcut: 'g-b', to },
          { id: 'create-board', label: 'New board', icon: 'i-lucide-square-plus', to: `${to}?new=1` }
        ]
      : []
  }
}
