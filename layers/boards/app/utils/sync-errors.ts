/**
 * What a rejected boards call says (D22). The api client rejects with a `$fetch`-shaped
 * error: `statusCode` on the error, the response body in `data` (`{ statusCode,
 * statusMessage, data: { code, reason, ids } }`). A rejection with no HTTP status never
 * reached the server: the network is down.
 */
export interface SyncFailure {
  /** The HTTP status; null when the call got no response (offline). */
  readonly status: number | null
  /** `data.reason` of a 409: `revision_conflict` or `id_conflict`. */
  readonly reason: string | null
  /** `data.ids` of a revision conflict: the cards that changed on the server. */
  readonly ids: ReadonlyArray<string>
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

export const failureOf = (error: unknown): SyncFailure => {
  const e = record(error)
  const status = typeof e?.statusCode === 'number' ? e.statusCode : null
  const body = record(e?.data)
  // The response body wraps the detail in its own `data`; a flat `{ reason, ids }` is read too.
  const detail = record(body?.data) ?? body
  const ids = Array.isArray(detail?.ids) ? detail.ids.filter((id): id is string => typeof id === 'string') : []
  return { status, reason: typeof detail?.reason === 'string' ? detail.reason : null, ids }
}

/**
 * Failures that say nothing about the ops themselves (U1): no connection (no HTTP status), a
 * 5xx, 408 or 429. The ops are kept and the same batch is retried. Everything else rejects them.
 */
export const isTransient = (error: unknown): boolean => {
  const { status } = failureOf(error)
  return status === null || status >= 500 || status === 408 || status === 429
}

/** The cards whose revision moved on the server, when the error is a revision conflict (409). */
export const revisionConflictIds = (error: unknown): ReadonlyArray<string> | null => {
  const { status, reason, ids } = failureOf(error)
  return status === 409 && reason === 'revision_conflict' && ids.length > 0 ? ids : null
}
