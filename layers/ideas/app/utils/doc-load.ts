// What a proposal's document fetch means for deciding it (M4 S8). Pure: the diff component only places it.
//
// A document that no longer exists (404) is a real answer: Accept stays possible and the server
// refuses it as stale. Any other failure (network, 5xx, 403) is *not* an answer: the person has not
// seen the current text, so Accept and Edit stay off until a retry loads it.

export const DOC_GONE_MESSAGE = 'This document no longer exists. Accepting will ask you to reload.'
export const DOC_FAILED_MESSAGE = 'Could not load the current text.'

export type DocLoad
  = | { state: 'loading' }
    | { state: 'loaded', version: number }
    | { state: 'gone' }
    | { state: 'failed' }

/**
 * What a document's load tells the card: the version it showed, `null` when the document is gone,
 * and nothing (`undefined`) while loading or after a failed load.
 */
export function shownVersion(load: DocLoad): number | null | undefined {
  if (load.state === 'loaded') return load.version
  return load.state === 'gone' ? null : undefined
}

/** Accept and Edit wait until every document the proposal enriches has said what it showed. */
export const decisionReady = (wanted: readonly string[], shown: ReadonlyMap<string, number | null>): boolean =>
  wanted.every(id => shown.has(id))

/** The state of one document's fetch. Text already loaded wins over a later failed refresh. */
export function docLoad(query: { data: { version: number } | null | undefined, error: unknown }): DocLoad {
  if (query.data) return { state: 'loaded', version: query.data.version }
  if (query.error === null || query.error === undefined) return { state: 'loading' }
  const status = (query.error as { statusCode?: unknown }).statusCode
  return status === 404 ? { state: 'gone' } : { state: 'failed' }
}
