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

  it('tells every handler to resync', () => {
    const live = createLiveHandlers()
    const onResync = vi.fn()
    live.register('docs', { onChange: () => {}, onResync })

    live.resync('acme')

    expect(onResync).toHaveBeenCalledWith('acme')
  })
})
