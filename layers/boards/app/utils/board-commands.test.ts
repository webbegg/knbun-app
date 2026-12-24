import { describe, expect, it } from 'vitest'
import { BOARDS_PROJECT_SECTION_ORDER, BOARDS_SIDEBAR_LINK, boardCommands } from './board-commands'

describe('boards in the command palette (S7, D12)', () => {
  it('offers "Go to boards" on g-b and "New board" inside a workspace', () => {
    expect(boardCommands('acme')).toEqual({
      id: 'boards',
      label: 'Boards',
      order: 26.5,
      items: [
        { id: 'go-boards', label: 'Go to boards', icon: 'i-lucide-layout-dashboard', shortcut: 'g-b', to: '/acme/boards' },
        { id: 'create-board', label: 'New board', icon: 'i-lucide-square-plus', to: '/acme/boards?new=1' }
      ]
    })
  })

  it('sits between Documents (26) and Ideas (27)', () => {
    const { order } = boardCommands('acme')
    expect(order).toBeGreaterThan(26)
    expect(order).toBeLessThan(27)
  })

  it('the sidebar link opens the boards list, after Documents (11) and before Workbench (12)', () => {
    expect(BOARDS_SIDEBAR_LINK).toMatchObject({ id: 'boards', label: 'Boards', path: 'boards' })
    expect(BOARDS_SIDEBAR_LINK.order).toBeGreaterThan(11)
    expect(BOARDS_SIDEBAR_LINK.order).toBeLessThan(12)
  })

  it('the project section comes after Documents (10) and before Workbench sessions (20)', () => {
    expect(BOARDS_PROJECT_SECTION_ORDER).toBeGreaterThan(10)
    expect(BOARDS_PROJECT_SECTION_ORDER).toBeLessThan(20)
  })

  it('offers nothing outside a workspace', () => {
    expect(boardCommands(undefined).items).toEqual([])
    expect(boardCommands('').items).toEqual([])
    expect(boardCommands(['a', 'b']).items).toEqual([])
  })
})
