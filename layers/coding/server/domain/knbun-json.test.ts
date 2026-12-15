import { describe, expect, it } from 'vitest'
import { DEFAULT_ALLOWED_HOSTS, allowedHosts, parseKnbunJson } from './knbun-json'

// A repo's knbun.json (M6 S4): setup and test commands, and the hosts its commands may reach.

describe('parseKnbunJson', () => {
  it('reads setup, test and network, each optional', () => {
    expect(parseKnbunJson('{"setup":["pnpm install"],"test":["pnpm test","pnpm lint"],"network":["registry.yarnpkg.com","*.githubusercontent.com"]}')).toEqual({
      ok: true, config: { setup: ['pnpm install'], test: ['pnpm test', 'pnpm lint'], network: ['registry.yarnpkg.com', '*.githubusercontent.com'] }
    })
    expect(parseKnbunJson('{}')).toEqual({ ok: true, config: { setup: [], test: [], network: [] } })
    expect(parseKnbunJson(null)).toEqual({ ok: true, config: { setup: [], test: [], network: [] } })
  })

  it.each([
    ['not JSON', '{setup:', 'knbun.json is not valid JSON'],
    ['six setup commands', JSON.stringify({ setup: ['a', 'b', 'c', 'd', 'e', 'f'] }), 'setup'],
    ['an empty command', JSON.stringify({ test: [''] }), 'test'],
    ['a long command', JSON.stringify({ test: ['x'.repeat(501)] }), 'test'],
    ['21 hosts', JSON.stringify({ network: Array.from({ length: 21 }, (_, i) => `h${i}.example.com`) }), 'network'],
    ['a URL, not a host', JSON.stringify({ network: ['https://example.com'] }), 'network'],
    ['a wildcard in the middle', JSON.stringify({ network: ['api.*.example.com'] }), 'network'],
    ['a bare wildcard', JSON.stringify({ network: ['*'] }), 'network'],
    ['localhost', JSON.stringify({ network: ['localhost'] }), 'network'],
    ['an IP address', JSON.stringify({ network: ['10.0.0.1'] }), 'network'],
    ['an unknown field', JSON.stringify({ deploy: ['x'] }), 'deploy']
  ])('refuses %s, naming the field', (_name, text, field) => {
    const result = parseKnbunJson(text)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.error).toContain(field)
  })
})

describe('allowedHosts', () => {
  it('is the defaults plus the repo\'s own hosts, without duplicates, lowercased', () => {
    expect(DEFAULT_ALLOWED_HOSTS).toEqual(['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'proxy.golang.org'])
    expect(allowedHosts({ setup: [], test: [], network: ['Registry.Yarnpkg.com', 'pypi.org'] })).toEqual([...DEFAULT_ALLOWED_HOSTS, 'registry.yarnpkg.com'])
  })
})
