import type { H3Event } from 'h3'
import { clientIp, createRateLimiter } from '#layers/core/server/http/rate-limit'
import type { RateLimiter } from '#layers/core/server/http/rate-limit'

const limiters = new Map<string, RateLimiter>()

/** One shared limiter per name, for the life of the server process. */
export function useRateLimiter(name: string, options: { max: number, windowMs: number }): RateLimiter {
  let limiter = limiters.get(name)
  if (!limiter) {
    limiter = createRateLimiter(options)
    limiters.set(name, limiter)
  }
  return limiter
}

/** The client's IP address, for rate limits. See NUXT_TRUST_PROXY. */
export function requestIp(event: H3Event): string {
  return clientIp({
    remote: getRequestIP(event),
    forwardedFor: getRequestHeader(event, 'x-forwarded-for'),
    trustProxy: Boolean(useRuntimeConfig().trustProxy)
  })
}
