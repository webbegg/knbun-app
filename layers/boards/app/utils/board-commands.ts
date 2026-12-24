import type { CommandGroup } from '#layers/ui/app/utils/commands'

export const BOARDS_ICON = 'i-lucide-layout-dashboard'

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
