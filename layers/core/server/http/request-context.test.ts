import { describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { createTestEvent } from './testing'
import { RateLimiters, RequestIp } from './request-context'

const eventFrom = (remoteAddress: string, headers: Record<string, string> = {}) =>
  createTestEvent(new Request('http://localhost/api/auth/login', { method: 'POST', headers }), { remoteAddress })

const ipOf = (trustProxy: boolean, event: ReturnType<typeof eventFrom>) =>
  Effect.runSync(Effect.provide(Effect.map(Effect.service(RequestIp), r => r.of(event)), RequestIp.layer({ trustProxy })))

describe('RequestIp', () => {
  it('uses the socket address and ignores X-Forwarded-For unless the proxy is trusted', () => {
    const event = eventFrom('198.51.100.7', { 'x-forwarded-for': '1.2.3.4' })
    expect(ipOf(false, event)).toBe('198.51.100.7')
    expect(ipOf(true, event)).toBe('1.2.3.4')
  })
})

describe('RateLimiters', () => {
  it('shares one limiter per name', () => {
    const [first, second, other] = Effect.runSync(Effect.provide(Effect.map(Effect.service(RateLimiters), limiters => [
      limiters.get('login', { max: 1, windowMs: 1000 }),
      limiters.get('login', { max: 1, windowMs: 1000 }),
      limiters.get('signup', { max: 1, windowMs: 1000 })
    ]), RateLimiters.layerFresh()))
    expect(first).toBe(second)
    expect(first).not.toBe(other)
  })
})
