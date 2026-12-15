import { describe, expect, it } from 'vitest'
import { DOC_FAILED_MESSAGE, DOC_GONE_MESSAGE, decisionReady, docLoad, shownVersion } from './doc-load'
import type { DocLoad } from './doc-load'

const notFound = { statusCode: 404, statusMessage: 'Not Found' }

describe('docLoad: what a proposal\'s document fetch means for Accept (R3-002)', () => {
  it('is loading until the document or an error arrives', () => {
    expect(docLoad({ data: undefined, error: null })).toEqual({ state: 'loading' })
  })

  it('names the version it loaded, which Accept sends as the base', () => {
    expect(docLoad({ data: { version: 7 }, error: null })).toEqual({ state: 'loaded', version: 7 })
  })

  it('treats a 404 as the document being gone: Accept stays possible and the server answers stale', () => {
    expect(docLoad({ data: undefined, error: notFound })).toEqual({ state: 'gone' })
  })

  it.each([
    ['a network error', new TypeError('fetch failed')],
    ['a 500', { statusCode: 500 }],
    ['a 403', { statusCode: 403 }],
    ['a 401', { statusCode: 401 }],
    ['a 429', { statusCode: 429 }]
  ])('treats %s as a failed load, never as gone', (_name, error) => {
    expect(docLoad({ data: undefined, error })).toEqual({ state: 'failed' })
  })

  it('keeps showing the text it already has when a later refresh fails', () => {
    expect(docLoad({ data: { version: 3 }, error: { statusCode: 500 } })).toEqual({ state: 'loaded', version: 3 })
  })

  it('has plain messages for both outcomes', () => {
    expect(DOC_GONE_MESSAGE).toBe('This document no longer exists. Accepting will ask you to reload.')
    expect(DOC_FAILED_MESSAGE).toBe('Could not load the current text.')
  })
})

describe('the card\'s Accept/Edit gating while a document load fails (R3-001b)', () => {
  /** What the card does: each document's load says what it shows; Accept and Edit wait for all of them. */
  const cardReady = (wanted: string[], loads: Record<string, DocLoad>) => {
    const shown = new Map<string, number | null>()
    for (const id of wanted) {
      const version = shownVersion(loads[id]!)
      if (version !== undefined) shown.set(id, version)
    }
    return decisionReady(wanted, shown)
  }

  it('says nothing while loading or after a failed load, a version when loaded, null when gone', () => {
    expect(shownVersion({ state: 'loading' })).toBeUndefined()
    expect(shownVersion({ state: 'failed' })).toBeUndefined()
    expect(shownVersion({ state: 'loaded', version: 4 })).toBe(4)
    expect(shownVersion({ state: 'gone' })).toBeNull()
  })

  it('stays not ready while any document\'s load has failed, and becomes ready after a retry loads it', () => {
    expect(cardReady(['a', 'b'], { a: { state: 'loaded', version: 1 }, b: { state: 'failed' } })).toBe(false)
    expect(cardReady(['a', 'b'], { a: { state: 'loaded', version: 1 }, b: { state: 'loading' } })).toBe(false)
    expect(cardReady(['a', 'b'], { a: { state: 'loaded', version: 1 }, b: { state: 'loaded', version: 2 } })).toBe(true)
  })

  it('is ready when a document is gone (the server then answers stale) and when nothing is enriched', () => {
    expect(cardReady(['a'], { a: { state: 'gone' } })).toBe(true)
    expect(decisionReady([], new Map())).toBe(true)
  })
})
