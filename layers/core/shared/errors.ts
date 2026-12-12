import { Schema } from 'effect'

/**
 * Domain errors are thrown by use-cases and translated to HTTP errors at the
 * API edge (see server/utils/api.ts). Use-cases never import h3.
 */
export type DomainErrorCode = 'not_found' | 'conflict' | 'forbidden' | 'unauthorized' | 'invalid' | 'unsupported_media_type' | 'rate_limited'

export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode, message: string, readonly retryAfterSeconds?: number) {
    super(message)
    this.name = 'DomainError'
  }
}

export const notFound = (message = 'Not found') => new DomainError('not_found', message)
export const conflict = (message: string) => new DomainError('conflict', message)
export const forbidden = (message = 'Forbidden') => new DomainError('forbidden', message)
export const invalid = (message: string) => new DomainError('invalid', message)
export const rateLimited = (message: string, retryAfterMs: number) =>
  new DomainError('rate_limited', message, Math.max(1, Math.ceil(retryAfterMs / 1000)))
export const unauthorized = (message = 'Unauthorized') => new DomainError('unauthorized', message)

// Effect use-cases fail with these. The HTTP edge (`respondErrors` in
// core/server/http/errors.ts) answers each with today's h3 error body and status.

export class NotFound extends Schema.TaggedError<NotFound>()('NotFound', { message: Schema.String }, { httpApiStatus: 404 }) {}

export class Conflict extends Schema.TaggedError<Conflict>()('Conflict', { message: Schema.String }, { httpApiStatus: 409 }) {}

export class Forbidden extends Schema.TaggedError<Forbidden>()('Forbidden', { message: Schema.String }, { httpApiStatus: 403 }) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()('Unauthorized', { message: Schema.String }, { httpApiStatus: 401 }) {}

export class Invalid extends Schema.TaggedError<Invalid>()('Invalid', { message: Schema.String }, { httpApiStatus: 400 }) {}

export class UnsupportedMediaType extends Schema.TaggedError<UnsupportedMediaType>()('UnsupportedMediaType', { message: Schema.String }, { httpApiStatus: 415 }) {}

/** Over a rate limit. `retryAfterSeconds` (whole seconds, at least 1) goes out as `retry-after`. */
export class RateLimited extends Schema.TaggedError<RateLimited>()('RateLimited', { message: Schema.String, retryAfterSeconds: Schema.Number }, { httpApiStatus: 429 }) {
  static fromMs(message: string, retryAfterMs: number) {
    return new RateLimited({ message, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) })
  }
}

/** The mail provider failed: not the person's doing. */
export class MailUnavailable extends Schema.TaggedError<MailUnavailable>()('MailUnavailable', {}, { httpApiStatus: 503 }) {}

/** Every domain failure class; `DomainFailure` is derived from this list, so the two cannot drift. */
export const DOMAIN_FAILURES = [NotFound, Conflict, Forbidden, Unauthorized, Invalid, UnsupportedMediaType, RateLimited, MailUnavailable] as const

export type DomainFailure = InstanceType<(typeof DOMAIN_FAILURES)[number]>

export const isDomainFailure = (error: unknown): error is DomainFailure =>
  DOMAIN_FAILURES.some(failure => error instanceof failure)
