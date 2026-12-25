import { describe, expect, it, vi } from 'vitest'
import { createLiveHandlers } from './live'

describe('live handlers', () => {
  it('hands a docs change to the docs handler, and reports it handled', () => {
    const live = createLiveHandlers()
    const onChange = vi.fn()
    live.register('docs', { onChange })

    const event = { scope: 'docs', documentId: 'd1', projectId: null } as const
    expect(live.dispatch(event, 'acme')).toBe(true)
    expect(onChange).toHaveBeenCalledWith(event, 'acme')
  })

  it('leaves the issue and workspace scopes to the issue stream, and ignores unregistered ones', () => {
    const live = createLiveHandlers()
    const onChange = vi.fn()
    live.register('docs', { onChange })

    expect(live.dispatch({ scope: 'issue', teamKey: 'AR', identifier: 'AR-1' }, 'acme')).toBe(false)
    expect(live.dispatch({ scope: 'timeline', teamKey: 'AR', identifier: 'AR-1' }, 'acme')).toBe(false)
    expect(live.dispatch({ scope: 'workspace', issues: false }, 'acme')).toBe(false)
    expect(createLiveHandlers().dispatch({ scope: 'docs', documentId: 'd1', projectId: null }, 'acme')).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('calls listeners after the owning handler, never replacing it (boards phase 2 D12)', () => {
    const live = createLiveHandlers()
    const calls: string[] = []
    live.register('docs', { onChange: () => calls.push('owner') })
    live.listen('boards-refs', 'docs', { onChange: () => calls.push('listener') })
    live.listen('boards-refs', 'docs', { onChange: () => calls.push('listener again') })

    live.dispatch({ scope: 'docs', documentId: 'd1', projectId: null }, 'acme')
    expect(calls).toEqual(['owner', 'listener again'])
  })

  it('calls a listener on a scope no handler owns, and on resync', () => {
    const live = createLiveHandlers()
    const onChange = vi.fn()
    const onResync = vi.fn()
    live.listen('boards-refs', 'ideas', { onChange, onResync })

    const event = { scope: 'ideas', ideaId: 'i1' } as const
    expect(live.dispatch(event, 'acme')).toBe(true)
    expect(onChange).toHaveBeenCalledWith(event, 'acme')
    live.resync('acme')
    expect(onResync).toHaveBeenCalledWith('acme')
  })

  it('tells every handler to resync', () => {
    const live = createLiveHandlers()
    const onResync = vi.fn()
    live.register('docs', { onChange: () => {}, onResync })

    live.resync('acme')

    expect(onResync).toHaveBeenCalledWith('acme')
  })
})
