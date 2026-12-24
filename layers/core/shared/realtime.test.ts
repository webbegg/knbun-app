import { describe, expect, it } from 'vitest'
import { eventForClient, parseLiveChange } from './realtime'

describe('eventForClient', () => {
  const change = { scope: 'issue', teamKey: 'AR', identifier: 'AR-7' } as const

  it('skips the tab that made the change', () => {
    expect(eventForClient({ ...change, origin: 'tab-1234abcd' }, 'tab-1234abcd')).toBeNull()
    expect(eventForClient({ scope: 'workspace', issues: false, origin: 'tab-1234abcd' }, 'tab-1234abcd')).toBeNull()
  })

  it('sends everyone else the change without the origin, so tab ids never leak', () => {
    expect(eventForClient({ ...change, origin: 'tab-1234abcd' }, 'tab-other-99')).toEqual(change)
    expect(eventForClient({ ...change, origin: null }, null)).toEqual(change)
    expect(eventForClient({ ...change, origin: null }, 'tab-1234abcd')).toEqual(change)
    expect(eventForClient({ scope: 'workspace', issues: true, origin: 'tab-1234abcd' }, null)).toEqual({ scope: 'workspace', issues: true })
    expect(eventForClient({ scope: 'docs', documentId: 'd1', projectId: null, origin: 'tab-1234abcd' }, 'tab-other-99'))
      .toEqual({ scope: 'docs', documentId: 'd1', projectId: null })
    expect(eventForClient({ scope: 'boards', boardIds: ['b1'], origin: 'tab-1234abcd' }, 'tab-other-99')).toEqual({ scope: 'boards', boardIds: ['b1'] })
    expect(eventForClient({ scope: 'boards', boardIds: ['b1'], origin: 'tab-1234abcd' }, 'tab-1234abcd')).toBeNull()
  })
})

describe('parseLiveChange', () => {
  it('accepts a well-formed issue change', () => {
    const event = { scope: 'issue', teamKey: 'AR', identifier: 'AR-7' }
    expect(parseLiveChange(JSON.stringify(event))).toEqual(event)
  })

  it('accepts a workspace change (labels or projects)', () => {
    expect(parseLiveChange('{"scope":"workspace","issues":true}')).toEqual({ scope: 'workspace', issues: true })
  })

  it('accepts a docs change, workspace-level or in a project', () => {
    expect(parseLiveChange('{"scope":"docs","documentId":"d1","projectId":null}')).toEqual({ scope: 'docs', documentId: 'd1', projectId: null })
    expect(parseLiveChange('{"scope":"docs","documentId":"d1","projectId":"p1"}')).toEqual({ scope: 'docs', documentId: 'd1', projectId: 'p1' })
  })

  it('accepts a sessions change, in a project or in none (M2 S6)', () => {
    expect(parseLiveChange('{"scope":"sessions","sessionId":"s1","projectId":"p1"}')).toEqual({ scope: 'sessions', sessionId: 's1', projectId: 'p1' })
    expect(parseLiveChange('{"scope":"sessions","sessionId":"s1","projectId":null}')).toEqual({ scope: 'sessions', sessionId: 's1', projectId: null })
    expect(parseLiveChange('{"scope":"ideas","ideaId":"i1"}')).toEqual({ scope: 'ideas', ideaId: 'i1' })
  })

  it('accepts a boards change with the ids of the boards it touched', () => {
    expect(parseLiveChange('{"scope":"boards","boardIds":["b1","b2"]}')).toEqual({ scope: 'boards', boardIds: ['b1', 'b2'] })
    expect(parseLiveChange('{"scope":"boards","boardIds":[]}')).toEqual({ scope: 'boards', boardIds: [] })
  })

  it('rejects anything else instead of throwing', () => {
    for (const raw of ['', 'nope', '[]', 'null', '{"scope":"drop","teamKey":"AR","identifier":"AR-1"}', '{"scope":"issue"}', '{"scope":"workspace"}',
      '{"scope":"sessions","sessionId":"s1"}', '{"scope":"sessions","sessionId":"","projectId":null}',
      '{"scope":"docs","documentId":"d1"}', '{"scope":"docs","documentId":"","projectId":null}', '{"scope":"unknown","documentId":"d1","projectId":null}',
      '{"scope":"boards"}', '{"scope":"boards","boardIds":"b1"}', '{"scope":"boards","boardIds":[""]}', '{"scope":"boards","boardIds":[1]}']) {
      expect(parseLiveChange(raw)).toBeNull()
    }
  })
})
