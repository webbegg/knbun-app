/**
 * Domain errors are thrown by use-cases and translated to HTTP errors at the
 * API edge (see server/utils/http.ts). Use-cases never import h3.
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
