import { describe, expect, it } from 'vitest'
import { eventForClient, parseIssueEvent } from './events'

describe('eventForClient', () => {
  const change = { scope: 'issue', teamKey: 'AR', identifier: 'AR-7' } as const

  it('skips the tab that made the change', () => {
    expect(eventForClient({ ...change, origin: 'tab-1234abcd' }, 'tab-1234abcd')).toBeNull()
  })

  it('sends everyone else the change without the origin, so tab ids never leak', () => {
    expect(eventForClient({ ...change, origin: 'tab-1234abcd' }, 'tab-other-99')).toEqual(change)
    expect(eventForClient({ ...change, origin: null }, null)).toEqual(change)
    expect(eventForClient({ ...change, origin: null }, 'tab-1234abcd')).toEqual(change)
  })
})

describe('parseIssueEvent', () => {
  it('accepts a well-formed change', () => {
    const event = { scope: 'issue', teamKey: 'AR', identifier: 'AR-7' }
    expect(parseIssueEvent(JSON.stringify(event))).toEqual(event)
  })

  it('rejects anything else instead of throwing', () => {
    for (const raw of ['', 'nope', '[]', 'null', '{"scope":"drop","teamKey":"AR","identifier":"AR-1"}', '{"scope":"issue"}']) {
      expect(parseIssueEvent(raw)).toBeNull()
    }
  })
})
