/**
 * In-memory sliding-window rate limiter. knbun runs as a single server process (one
 * SQLite database), so memory is enough; the counts reset when the server restarts.
 */
export interface RateLimiter {
  /** Whether `key` may go on, and if not, how long until it may. Doesn't count as a hit. */
  check: (key: string) => { ok: true } | { ok: false, retryAfterMs: number }
  /** Counts one hit for `key`. */
  hit: (key: string) => void
  /** How many keys are tracked (for tests). */
  size: () => number
}

export function createRateLimiter(options: { max: number, windowMs: number, now?: () => number }): RateLimiter {
  const { max, windowMs } = options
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

  return {
    check(key) {
      const at = now()
      const list = recent(key, at)
      if (list.length < max) {
        return { ok: true }
      }
      return { ok: false, retryAfterMs: list[list.length - max]! + windowMs - at }
    },
    hit(key) {
      const at = now()
      sweep(at)
      hits.set(key, [...recent(key, at), at])
    },
    size: () => hits.size
  }
}

/**
 * The client's IP address. Behind a reverse proxy (`trustProxy`), it is the last
 * X-Forwarded-For entry, the one the proxy appended: earlier entries come from the
 * client and can be anything.
 */
export function clientIp(input: { remote: string | undefined, forwardedFor: string | undefined, trustProxy: boolean }): string {
  const forwarded = input.trustProxy ? input.forwardedFor?.split(',').map(s => s.trim()).filter(Boolean).at(-1) : undefined
  const ip = forwarded ?? input.remote
  if (!ip) {
    return 'unknown'
  }
  return ip.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1')
}
