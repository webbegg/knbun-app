import { describe, expect, it, vi } from 'vitest'
import { buildShortcutSheet, collectShortcuts, nextKeys, paletteItem, shortcutToKbds, sortGroups } from './commands'
import type { CommandGroup, ShortcutHintGroup } from './commands'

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

describe('buildShortcutSheet', () => {
  const hints = (id: string, order: number, items: ShortcutHintGroup['hints']): ShortcutHintGroup => ({ id, label: id, order, hints: items })

  it('lists command shortcuts and hints in group order, as display keys', () => {
    const sheet = buildShortcutSheet(
      [
        group('nav', 10, [
          { id: 'inbox', label: 'Go to inbox', shortcut: 'g-i' },
          { id: 'plain', label: 'No shortcut' }
        ]),
        group('actions', 5, [{ id: 'new', label: 'Create issue', shortcut: 'c' }])
      ],
      [hints('list', 1, [{ label: 'Move down', keys: ['j', 'arrowdown'] }])]
    )

    expect(sheet).toEqual([
      { id: 'list', label: 'list', rows: [{ label: 'Move down', keys: [['J'], ['arrowdown']] }] },
      { id: 'actions', label: 'actions', rows: [{ label: 'Create issue', keys: [['C']] }] },
      { id: 'nav', label: 'nav', rows: [{ label: 'Go to inbox', keys: [['G', 'I']] }] }
    ])
  })

  it('shows a context-dependent (disabled) command too, since its key exists', () => {
    const sheet = buildShortcutSheet([group('a', 1, [{ id: 's', label: 'Change status', shortcut: 's', disabled: true }])], [])

    expect(sheet[0]!.rows).toEqual([{ label: 'Change status', keys: [['S']] }])
  })

  it('lists a key once, under whoever claims it first', () => {
    const sheet = buildShortcutSheet(
      [
        group('a', 1, [{ id: 'one', label: 'One', shortcut: 'c' }]),
        group('b', 2, [{ id: 'two', label: 'Two', shortcut: 'c' }, { id: 'three', label: 'Three', shortcut: 'd' }])
      ],
      [hints('h', 3, [{ label: 'Also c', keys: ['c', 'e'] }])]
    )

    expect(sheet.map(s => s.rows)).toEqual([
      [{ label: 'One', keys: [['C']] }],
      [{ label: 'Three', keys: [['D']] }],
      [{ label: 'Also c', keys: [['E']] }]
    ])
  })

  it('drops sections with nothing to show', () => {
    const sheet = buildShortcutSheet([group('empty', 1, [{ id: 'x', label: 'X' }])], [hints('none', 2, [])])

    expect(sheet).toEqual([])
  })
})

describe('paletteItem', () => {
  it('keeps today\'s shape for enabled commands and disabled ones without a reason', () => {
    expect(paletteItem({ id: 'new', label: 'New issue', icon: 'i-lucide-plus', suffix: 'Team', shortcut: 'c' }))
      .toEqual({ id: 'new', label: 'New issue', icon: 'i-lucide-plus', suffix: 'Team', disabled: undefined, kbds: ['C'] })
    expect(paletteItem({ id: 'off', label: 'Off', suffix: 'Team', disabled: true }))
      .toEqual({ id: 'off', label: 'Off', icon: undefined, suffix: 'Team', disabled: true, kbds: undefined })
  })

  it('shows the reason as the suffix of a disabled command', () => {
    expect(paletteItem({ id: 'undo', label: 'Undo', suffix: 'Last change', shortcut: 'meta_z', disabled: true, disabledReason: 'Nothing to undo' }))
      .toMatchObject({ disabled: true, suffix: 'Nothing to undo', kbds: ['meta', 'Z'] })
  })

  it('ignores the reason while the command is enabled', () => {
    expect(paletteItem({ id: 'undo', label: 'Undo', suffix: 'Last change', disabledReason: 'Nothing to undo' }))
      .toMatchObject({ suffix: 'Last change' })
  })
})

describe('nextKeys', () => {
  it('lists the enabled sequences after a first key, first claimant winning', () => {
    const groups = [
      group('later', 2, [
        { id: 'docs', label: 'Go to docs', shortcut: 'g-d' },
        { id: 'inbox-late', label: 'Inbox again', shortcut: 'g-i' }
      ]),
      group('nav', 1, [
        { id: 'off', label: 'Go to trash', shortcut: 'g-i', disabled: true },
        { id: 'inbox', label: 'Go to inbox', shortcut: 'g-i' },
        { id: 'new', label: 'New issue', shortcut: 'c' },
        { id: 'trash', label: 'Go to trash', shortcut: 'g-t', disabled: true }
      ])
    ]

    expect(nextKeys(groups, 'g')).toEqual([
      { key: 'I', label: 'Go to inbox' },
      { key: 'D', label: 'Go to docs' }
    ])
  })

  it('is empty when no sequence starts with the key', () => {
    expect(nextKeys([group('nav', 1, [{ id: 'new', label: 'New issue', shortcut: 'c' }])], 'c')).toEqual([])
  })
})
