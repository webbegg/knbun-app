import { Schema } from 'effect'

// Use-cases fail with these; they never import h3. The HTTP edge (`respondErrors` in
// core/server/http/errors.ts) answers each with today's h3 error body: its status, its
// message as `statusMessage`, and its `code` as `data.code`.

export class NotFound extends Schema.TaggedError<NotFound>()('NotFound', { message: Schema.String }, { httpApiStatus: 404 }) {
  get code() {
    return 'not_found' as const
  }
}

/**
 * `reason`, when set, goes out as `data.reason`: which conflict, for a client that acts on it.
 * `ids`, when set, goes out as `data.ids`: what conflicted (the boards' stale cards).
 */
export class Conflict extends Schema.TaggedError<Conflict>()('Conflict', {
  message: Schema.String,
  reason: Schema.optionalKey(Schema.String),
  ids: Schema.optionalKey(Schema.Array(Schema.String))
}, { httpApiStatus: 409 }) {
  get code() {
    return 'conflict' as const
  }
}

export class Forbidden extends Schema.TaggedError<Forbidden>()('Forbidden', { message: Schema.String }, { httpApiStatus: 403 }) {
  get code() {
    return 'forbidden' as const
  }
}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()('Unauthorized', { message: Schema.String }, { httpApiStatus: 401 }) {
  get code() {
    return 'unauthorized' as const
  }
}

export class Invalid extends Schema.TaggedError<Invalid>()('Invalid', { message: Schema.String }, { httpApiStatus: 400 }) {
  get code() {
    return 'invalid' as const
  }
}

export class UnsupportedMediaType extends Schema.TaggedError<UnsupportedMediaType>()('UnsupportedMediaType', { message: Schema.String }, { httpApiStatus: 415 }) {
  get code() {
    return 'unsupported_media_type' as const
  }
}

/**
 * Over a rate limit. `retryAfterSeconds` (whole seconds, at least 1) goes out as `retry-after`,
 * and `reason`, when set, as `data.reason`.
 */
export class RateLimited extends Schema.TaggedError<RateLimited>()('RateLimited', { message: Schema.String, retryAfterSeconds: Schema.Number, reason: Schema.optionalKey(Schema.String) }, { httpApiStatus: 429 }) {
  get code() {
    return 'rate_limited' as const
  }

  static fromMs(message: string, retryAfterMs: number) {
    return new RateLimited({ message, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) })
  }
}

/** The mail provider failed: not the person's doing, so it has no `code` (as before). */
export class MailUnavailable extends Schema.TaggedError<MailUnavailable>()('MailUnavailable', {}, { httpApiStatus: 503 }) {}

/** Every domain failure class; `DomainFailure` is derived from this list, so the two cannot drift. */
export const DOMAIN_FAILURES = [NotFound, Conflict, Forbidden, Unauthorized, Invalid, UnsupportedMediaType, RateLimited, MailUnavailable] as const

export type DomainFailure = InstanceType<(typeof DOMAIN_FAILURES)[number]>

export const isDomainFailure = (error: unknown): error is DomainFailure =>
  DOMAIN_FAILURES.some(failure => error instanceof failure)
