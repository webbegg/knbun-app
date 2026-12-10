import { describe, expect, it } from 'vitest'
import { parseIssueEvent } from './events'

describe('parseIssueEvent', () => {
  it('accepts a well-formed event', () => {
    const event = { scope: 'issue', teamKey: 'AR', identifier: 'AR-7', origin: 'tab-1234abcd' }
    expect(parseIssueEvent(JSON.stringify(event))).toEqual(event)
  })

  it('accepts an event without an origin (a change made outside a tab)', () => {
    expect(parseIssueEvent('{"scope":"timeline","teamKey":"AR","identifier":"AR-1","origin":null}')?.origin).toBeNull()
  })

  it('rejects anything else instead of throwing', () => {
    for (const raw of ['', 'nope', '[]', 'null', '{"scope":"drop","teamKey":"AR","identifier":"AR-1","origin":null}', '{"scope":"issue"}']) {
      expect(parseIssueEvent(raw)).toBeNull()
    }
  })
})
