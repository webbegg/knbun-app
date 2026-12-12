import { getQuery, getRequestHeader } from 'h3'
import type { H3Event } from 'h3'
import { CLIENT_ID_HEADER, isClientId } from '#layers/core/shared/realtime'

/** The tab that sent the request, if it said so with a well-formed id (header, or `?client=` for EventSource). */
export function requestOriginOf(event: H3Event): string | null {
  const value = getRequestHeader(event, CLIENT_ID_HEADER) ?? getQuery(event).client
  return isClientId(value) ? value : null
}
