import { describe, expect, it, vi } from 'vitest'
import { collectShortcuts, shortcutToKbds, sortGroups } from './commands'
import type { CommandGroup } from './commands'

const group = (id: string, order: number, items: CommandGroup['items'] = []): CommandGroup => ({ id, label: id, order, items })

describe('shortcutToKbds', () => {
  it('splits sequences and combos into display keys', () => {
    expect(shortcutToKbds('g-i')).toEqual(['G', 'I'])
    expect(shortcutToKbds('meta_k')).toEqual(['meta', 'K'])
    expect(shortcutToKbds('c')).toEqual(['C'])
  })
})

describe('sortGroups', () => {
  it('orders groups by their order then label', () => {
    expect(sortGroups([group('b', 2), group('a', 1), group('c', 1)]).map(g => g.id)).toEqual(['a', 'c', 'b'])
  })
})

describe('collectShortcuts', () => {
  it('maps every enabled command shortcut to its action', () => {
    const run = vi.fn()
    const action = vi.fn()
    const { shortcuts } = collectShortcuts([
      group('nav', 1, [
        { id: 'inbox', label: 'Inbox', shortcut: 'g-i', to: '/inbox' },
        { id: 'new', label: 'New', shortcut: 'c', onSelect: action },
        { id: 'off', label: 'Off', shortcut: 'x', disabled: true, onSelect: action },
        { id: 'plain', label: 'No shortcut', onSelect: action }
      ])
    ], run)

    expect(Object.keys(shortcuts)).toEqual(['g-i', 'c'])
    shortcuts['g-i']!()
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ id: 'inbox' }))
  })

  it('reports shortcuts claimed by more than one command, keeping the first', () => {
    const run = vi.fn()
    const { shortcuts, conflicts } = collectShortcuts([
      group('a', 1, [{ id: 'one', label: 'One', shortcut: 'c' }]),
      group('b', 2, [{ id: 'two', label: 'Two', shortcut: 'c' }])
    ], run)

    expect(conflicts).toEqual([{ shortcut: 'c', commands: ['one', 'two'] }])
    shortcuts.c!()
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ id: 'one' }))
  })

  it('runs nothing while blocked (e.g. a letter typed to jump within an open menu)', () => {
    const run = vi.fn()
    let blocked = true
    const { shortcuts } = collectShortcuts([group('a', 1, [{ id: 'one', label: 'One', shortcut: 's' }])], run, () => blocked)

    shortcuts.s!()
    expect(run).not.toHaveBeenCalled()
    blocked = false
    shortcuts.s!()
    expect(run).toHaveBeenCalledOnce()
  })
})
