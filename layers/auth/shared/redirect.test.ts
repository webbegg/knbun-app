import { describe, expect, it } from 'vitest'
import { safeRedirect } from './redirect'

describe('safeRedirect', () => {
  it('keeps in-app paths', () => {
    expect(safeRedirect('/acme/team/ENG?x=1')).toBe('/acme/team/ENG?x=1')
  })

  it.each([
    'https://evil.test',
    '//evil.test',
    '/\\evil.test',
    'javascript:alert(1)',
    '/\t/evil.test',
    '/\n/evil.test',
    '/ /evil.test',
    '',
    undefined,
    ['/a', '/b']
  ])('falls back to / for %j', (value) => {
    expect(safeRedirect(value)).toBe('/')
  })
})
