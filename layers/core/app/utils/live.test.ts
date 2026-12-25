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

  it('calls the owning handler and a listener once each, the owner first (boards phase 2 D12)', () => {
    const live = createLiveHandlers()
    const calls: string[] = []
    live.register('docs', { onChange: () => calls.push('owner'), onResync: () => calls.push('owner resync') })
    live.listen('boards-refs', 'docs', { onChange: () => calls.push('listener'), onResync: () => calls.push('listener resync') })

    live.dispatch({ scope: 'docs', documentId: 'd1', projectId: null }, 'acme')
    expect(calls).toEqual(['owner', 'listener'])
    live.resync('acme')
    expect(calls).toEqual(['owner', 'listener', 'owner resync', 'listener resync'])
  })

  it('replaces a listener registered again under the same id (a plugin set up twice)', () => {
    const live = createLiveHandlers()
    const calls: string[] = []
    live.listen('boards-refs', 'docs', { onChange: () => calls.push('first') })
    live.listen('boards-refs', 'docs', { onChange: () => calls.push('second') })

    live.dispatch({ scope: 'docs', documentId: 'd1', projectId: null }, 'acme')
    expect(calls).toEqual(['second'])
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
