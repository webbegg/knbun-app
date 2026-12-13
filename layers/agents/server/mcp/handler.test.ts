import { describe, expect, it } from 'vitest'
import { isInitialize, sessionOwners } from './handler'
import { initializeMessage, mcpRequest } from './testing'

const ids = (dropped: ReadonlyArray<{ sessionId: string }>) => dropped.map(session => session.sessionId)

/** Opens one session for `userId` start to finish, returning everything dropped on the way. */
function open(owners: ReturnType<typeof sessionOwners>, userId: string, sessionId: string) {
  return [...owners.reserve(userId), ...owners.settle(userId, { sessionId, protocol: '2025-06-18' })]
}

describe('sessionOwners', () => {
  it('drops the user\'s own oldest session at their cap, before the new one is forwarded', () => {
    const owners = sessionOwners(10, 2)
    open(owners, 'ana', 'a1')
    open(owners, 'ana', 'a2')
    expect(ids(owners.reserve('ana'))).toEqual(['a1'])
    expect(owners.settle('ana', { sessionId: 'a3', protocol: '2025-06-18' })).toEqual([])
    expect(owners.isOwner('a1', 'ana')).toBe(false)
    expect(owners.isOwner('a2', 'ana')).toBe(true)
  })

  it('drops the oldest of anyone at the global bound only once a session has opened', () => {
    const owners = sessionOwners(2, 2)
    open(owners, 'bea', 'b1')
    open(owners, 'ana', 'a1')
    expect(owners.reserve('ana')).toEqual([])
    expect(owners.settle('ana', { sessionId: 'a2', protocol: '2025-06-18' })).toEqual([{ sessionId: 'b1', userId: 'bea', protocol: '2025-06-18' }])
  })

  it('costs other users nothing when McpServer refuses the initialize, however often', () => {
    const owners = sessionOwners(2, 2)
    open(owners, 'bea', 'b1')
    open(owners, 'bea', 'b2')
    for (let i = 0; i < 5; i++) {
      expect([...owners.reserve('ana'), ...owners.settle('ana', null)]).toEqual([])
    }
    expect(owners.isOwner('b1', 'bea') && owners.isOwner('b2', 'bea')).toBe(true)
  })

  it('counts initializes in flight against the cap, and never drops another user\'s session for a burst', () => {
    const owners = sessionOwners(3, 2)
    open(owners, 'bea', 'b1')
    // Five initializes from ana, all forwarded before any answers.
    const reserved = Array.from({ length: 5 }, () => owners.reserve('ana'))
    expect(reserved.flat()).toEqual([])

    const settled = ['a1', 'a2', 'a3', 'a4', 'a5'].flatMap(sessionId => owners.settle('ana', { sessionId, protocol: null }))
    expect(ids(settled)).toEqual(['a1', 'a2', 'a3'])
    expect(owners.isOwner('b1', 'bea')).toBe(true)
    expect(owners.isOwner('a4', 'ana') && owners.isOwner('a5', 'ana')).toBe(true)
    expect(owners.size).toEqual({ bindings: 3, opening: 0 })
  })

  it('releases the in-flight count of an initialize that opened nothing', () => {
    const owners = sessionOwners(10, 1)
    owners.reserve('ana')
    expect(owners.settle('ana', null)).toEqual([])
    expect(owners.reserve('ana')).toEqual([])
    expect(owners.size).toEqual({ bindings: 0, opening: 1 })
  })
})

describe('isInitialize', () => {
  const headers = { authorization: 'Bearer x' }

  it('accepts what McpServer would take as an initialize', async () => {
    expect(await isInitialize(mcpRequest(initializeMessage(), headers))).toBe(true)
  })

  it('refuses what McpServer would refuse before opening a session', async () => {
    const { id: _id, ...noId } = initializeMessage()
    const cases = [
      mcpRequest(initializeMessage(), { ...headers, accept: 'application/json' }),
      mcpRequest(initializeMessage(), { ...headers, origin: 'https://evil.example' }),
      mcpRequest(initializeMessage(), { ...headers, 'content-type': 'text/plain' }),
      mcpRequest(noId, headers),
      mcpRequest({ ...initializeMessage(), id: null }, headers),
      mcpRequest([initializeMessage()], headers),
      mcpRequest({ ...initializeMessage(), jsonrpc: '1.0' }, headers),
      mcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers)
    ]
    for (const request of cases) {
      expect(await isInitialize(request)).toBe(false)
    }
  })
})
