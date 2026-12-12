import { Context, Layer } from 'effect'
import { getRequestHeader, getRequestIP } from 'h3'
import type { H3Event } from 'h3'
import { clientIp, createRateLimiter } from './rate-limit'
import type { RateLimiter } from './rate-limit'

/**
 * The client's address of a request, for rate limits. Live: `clientIp` over the h3 event,
 * trusting X-Forwarded-For only with NUXT_TRUST_PROXY (runtime config, read once at startup).
 */
export class RequestIp extends Context.Service<RequestIp, {
  readonly of: (event: H3Event) => string
}>()('knbun/core/RequestIp') {
  static layer({ trustProxy }: { trustProxy: boolean }) {
    return Layer.succeed(RequestIp, RequestIp.of({
      of: event => clientIp({
        remote: getRequestIP(event),
        forwardedFor: getRequestHeader(event, 'x-forwarded-for'),
        trustProxy
      })
    }))
  }
}

/** One shared rate limiter per name, for the life of the process. */
export class RateLimiters extends Context.Service<RateLimiters, {
  readonly get: (name: string, options: { max: number, windowMs: number }) => RateLimiter
}>()('knbun/core/RateLimiters') {
  /** Over an existing registry, e.g. `useRateLimiter`, so old and new routes share counts. */
  static layerFrom(get: (name: string, options: { max: number, windowMs: number }) => RateLimiter) {
    return Layer.succeed(RateLimiters, RateLimiters.of({ get }))
  }

  /** A fresh registry, for tests. */
  static layerFresh(now?: () => number) {
    return Layer.sync(RateLimiters, () => {
      const limiters = new Map<string, RateLimiter>()
      return RateLimiters.of({
        get: (name, options) => {
          let limiter = limiters.get(name)
          if (!limiter) {
            limiter = createRateLimiter({ ...options, now })
            limiters.set(name, limiter)
          }
          return limiter
        }
      })
    })
  }
}
