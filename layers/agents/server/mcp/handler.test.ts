import { describe, expect, it } from 'vitest'
import { sessionOwners } from './handler'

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

  it('drops the oldest of anyone at the global bound, keeping what it needs to end the session', () => {
    const owners = sessionOwners(2, 2)
    open(owners, 'bea', 'b1')
    open(owners, 'ana', 'a1')
    expect(owners.reserve('ana')).toEqual([{ sessionId: 'b1', userId: 'bea', protocol: '2025-06-18' }])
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
  })

  it('releases the in-flight count of an initialize that opened nothing', () => {
    const owners = sessionOwners(10, 1)
    owners.reserve('ana')
    expect(owners.settle('ana', null)).toEqual([])
    expect(owners.reserve('ana')).toEqual([])
  })
})
