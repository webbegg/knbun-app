import { Context, Effect, Layer } from 'effect'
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

/**
 * The origin that links in emails point at. Live: `useAppUrl` (NUXT_APP_URL; the request's
 * origin only in dev). A missing NUXT_APP_URL in production is a defect (500), as before.
 */
export class AppUrl extends Context.Service<AppUrl, {
  readonly of: (event: H3Event) => Effect.Effect<string>
}>()('knbun/core/AppUrl') {
  static layerFrom(appUrl: (event: H3Event) => string) {
    return Layer.succeed(AppUrl, AppUrl.of({ of: event => Effect.sync(() => appUrl(event)) }))
  }
}

/** One shared rate limiter per name, for the life of the process. */
export class RateLimiters extends Context.Service<RateLimiters, {
  readonly get: (name: string, options: { max: number, windowMs: number }) => RateLimiter
}>()('knbun/core/RateLimiters') {
  /** Over an existing registry, e.g. `useRateLimiter`, so a limiter name means one count per process. */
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
