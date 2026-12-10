import { DomainError } from '#layers/core/shared/errors'

/**
 * Accepts only JSON request bodies, then validates them with the schema.
 * Requiring JSON blocks cross-site form posts: a browser cannot send
 * application/json cross-origin without a CORS preflight, which this API never grants.
 */
export function parseJsonBody<T>(contentType: string | undefined, body: unknown, schema: { parse: (data: unknown) => T }): T {
  const mediaType = contentType?.split(';')[0]?.trim().toLowerCase()
  if (mediaType !== 'application/json') {
    throw new DomainError('unsupported_media_type', 'Expected an application/json body')
  }
  return schema.parse(body)
}
