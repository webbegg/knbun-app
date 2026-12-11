import { describe, expect, it } from 'vitest'
import { clientIp, createRateLimiter } from './rate-limit'

describe('createRateLimiter', () => {
  function limiter(max = 3, windowMs = 1000) {
    let now = 0
    const limit = createRateLimiter({ max, windowMs, now: () => now })
    const tick = (ms: number) => {
      now += ms
    }
    return { limit, tick }
  }

  it('allows up to max hits per key within the window, then says when to retry', () => {
    const { limit, tick } = limiter()
    for (let i = 0; i < 3; i++) {
      expect(limit.check('a').ok).toBe(true)
      limit.hit('a')
      tick(100)
    }
    expect(limit.check('a')).toEqual({ ok: false, retryAfterMs: 700 })
    expect(limit.check('b').ok).toBe(true)
  })

  it('slides: old hits stop counting once they leave the window', () => {
    const { limit, tick } = limiter()
    limit.hit('a')
    tick(500)
    limit.hit('a')
    limit.hit('a')
    expect(limit.check('a').ok).toBe(false)
    tick(500)
    expect(limit.check('a').ok).toBe(true)
  })

  it('forgets keys whose hits have all expired', () => {
    const { limit, tick } = limiter(1, 1000)
    for (let i = 0; i < 100; i++) {
      limit.hit(`ip-${i}`)
    }
    expect(limit.size()).toBe(100)
    tick(1000)
    limit.hit('new')
    expect(limit.size()).toBe(1)
  })
})

describe('clientIp', () => {
  it('uses the socket address unless a proxy is trusted', () => {
    expect(clientIp({ remote: '10.0.0.1', forwardedFor: '1.2.3.4', trustProxy: false })).toBe('10.0.0.1')
  })

  it('behind a trusted proxy, takes the address that proxy appended (the last one)', () => {
    // The client can send any X-Forwarded-For; only the entry our proxy added is trustworthy.
    expect(clientIp({ remote: '10.0.0.1', forwardedFor: 'spoofed, 1.2.3.4', trustProxy: true })).toBe('1.2.3.4')
    expect(clientIp({ remote: '10.0.0.1', forwardedFor: undefined, trustProxy: true })).toBe('10.0.0.1')
  })

  it('writes IPv4-mapped IPv6 addresses as IPv4, and falls back to "unknown"', () => {
    expect(clientIp({ remote: '::ffff:1.2.3.4', forwardedFor: undefined, trustProxy: false })).toBe('1.2.3.4')
    expect(clientIp({ remote: undefined, forwardedFor: undefined, trustProxy: false })).toBe('unknown')
  })
})
