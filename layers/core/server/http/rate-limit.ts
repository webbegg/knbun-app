/**
 * In-memory sliding-window rate limiter. knbun runs as a single server process (one
 * SQLite database), so memory is enough; the counts reset when the server restarts.
 */
export interface RateLimiter {
  /** Whether `key` may go on, and if not, how long until it may. Doesn't count as a hit. */
  check: (key: string) => { ok: true } | { ok: false, retryAfterMs: number }
  /** Counts one hit for `key`. */
  hit: (key: string) => void
  /**
   * Checks and, if allowed, counts a hit in one step. Use it before slow work, so parallel
   * requests can't all pass the check before any of them counts.
   */
  consume: (key: string) => { ok: true } | { ok: false, retryAfterMs: number }
  /** Takes back the latest hit for `key` (the attempt turned out not to count). */
  release: (key: string) => void
  /** How many keys are tracked (for tests). */
  size: () => number
}

export function createRateLimiter(options: { max: number, windowMs: number, maxKeys?: number, now?: () => number }): RateLimiter {
  const { max, windowMs, maxKeys = 100_000 } = options
  const now = options.now ?? Date.now
  const hits = new Map<string, number[]>()
  let lastSweep = now()

  function recent(key: string, at: number): number[] {
    const list = (hits.get(key) ?? []).filter(t => t > at - windowMs)
    if (list.length) {
      hits.set(key, list)
    } else {
      hits.delete(key)
    }
    return list
  }

  // Drop keys with no hits left in the window, at most once per window, so memory stays bounded.
  function sweep(at: number) {
    if (at - lastSweep < windowMs) {
      return
    }
    lastSweep = at
    for (const key of [...hits.keys()]) {
      recent(key, at)
    }
  }

  function check(key: string): { ok: true } | { ok: false, retryAfterMs: number } {
    const at = now()
    const list = recent(key, at)
    if (list.length < max) {
      return { ok: true }
    }
    return { ok: false, retryAfterMs: list[list.length - max]! + windowMs - at }
  }

  function hit(key: string) {
    const at = now()
    sweep(at)
    const list = recent(key, at)
    // Re-insert, so the Map stays ordered from least to most recently hit.
    hits.delete(key)
    hits.set(key, [...list, at])
    // Past the cap, forget the keys hit longest ago, so memory stays bounded whatever the traffic.
    for (const oldest of hits.keys()) {
      if (hits.size <= maxKeys) {
        break
      }
      hits.delete(oldest)
    }
  }

  return {
    check,
    hit,
    consume(key) {
      const result = check(key)
      if (result.ok) {
        hit(key)
      }
      return result
    },
    release(key) {
      const list = hits.get(key)
      list?.pop()
      if (list && !list.length) {
        hits.delete(key)
      }
    },
    size: () => hits.size
  }
}

/** "2001:db8:1:2::/64" for any address in that /64, or undefined if `ip` isn't IPv6. */
function ipv6Block(ip: string): string | undefined {
  const address = ip.split('%')[0]!.toLowerCase()
  if (!address.includes(':') || !/^[0-9a-f:.]+$/.test(address)) {
    return undefined
  }
  const [head = '', tail, ...extra] = address.split('::')
  if (extra.length) {
    return undefined
  }
  // An embedded IPv4 address ("::1.2.3.4") takes up two groups.
  const groups = (part: string) => part ? part.split(':').flatMap(g => g.includes('.') ? ['0', '0'] : [g]) : []
  const left = groups(head)
  const right = tail === undefined ? [] : groups(tail)
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  if (full.length !== 8 || full.some(g => !/^[0-9a-f]{1,4}$/.test(g))) {
    return undefined
  }
  return `${full.slice(0, 4).map(g => Number.parseInt(g, 16).toString(16)).join(':')}::/64`
}

/**
 * The client's address, as a rate-limit key. Behind a reverse proxy (`trustProxy`), it is
 * the last X-Forwarded-For entry, the one the proxy appended: earlier entries come from the
 * client and can be anything. IPv6 addresses are grouped by /64, since one customer
 * usually gets a whole /64 and could otherwise rotate addresses freely.
 */
export function clientIp(input: { remote: string | undefined, forwardedFor: string | undefined, trustProxy: boolean }): string {
  const forwarded = input.trustProxy ? input.forwardedFor?.split(',').map(s => s.trim()).filter(Boolean).at(-1) : undefined
  const ip = forwarded ?? input.remote
  if (!ip) {
    return 'unknown'
  }
  const ipv4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
  return ipv4 ?? ipv6Block(ip) ?? ip
}
