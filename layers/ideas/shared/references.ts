import { REFERENCE_TITLE_MAX, REFERENCE_URL_MAX, REFERENCES_MAX } from './ideas'
import type { ReferenceKind } from './ideas'

/** A reference as capture stores it (S2). */
export interface ExtractedReference {
  url: string
  kind: ReferenceKind
  title: string | null
  timestampSeconds: number | null
}

function parse(url: string): URL | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null
  } catch {
    return null
  }
}

/** Whether `url` is an absolute `http` or `https` URL. */
export function isHttpUrl(url: string): boolean {
  return parse(url) !== null
}

/** The host itself or a subdomain of it, e.g. `m.youtube.com` for `youtube.com`. */
const onHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

const HOSTS: readonly { kind: ReferenceKind, match: (url: URL) => boolean }[] = [
  { kind: 'video', match: url => ['youtube.com', 'youtu.be', 'vimeo.com'].some(d => onHost(url.hostname, d)) },
  { kind: 'podcast', match: url => url.hostname === 'open.spotify.com' && /^\/episode(\/|$)/.test(url.pathname) },
  { kind: 'podcast', match: url => ['podcasts.apple.com', 'overcast.fm', 'pca.st'].some(d => onHost(url.hostname, d)) },
  { kind: 'repo', match: url => ['github.com', 'gitlab.com'].some(d => onHost(url.hostname, d)) }
]

/** The kind by host (S2's table); any other http(s) URL is an article, anything else `other`. */
export function referenceKind(url: string): ReferenceKind {
  const parsed = parse(url)
  if (parsed === null) {
    return 'other'
  }
  return HOSTS.find(row => row.match(parsed))?.kind ?? 'article'
}

/** `90`, `90s`, `1m30s`, `1h2m3s` in seconds; null for anything else. */
function seconds(value: string): number | null {
  if (/^\d+$/.test(value)) {
    return Number(value)
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value)
  if (match === null || value === '') {
    return null
  }
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)
}

/** A YouTube URL's `t=` or `start=` in seconds, or null. */
export function youtubeTimestamp(url: string): number | null {
  const parsed = parse(url)
  if (parsed === null || !['youtube.com', 'youtu.be'].some(d => onHost(parsed.hostname, d))) {
    return null
  }
  const value = parsed.searchParams.get('t') ?? parsed.searchParams.get('start')
  return value === null ? null : seconds(value)
}

/** The dedupe key: no `www.`, no fragment, no trailing slash, host in lower case. */
export function normalizeUrl(url: string): string {
  const parsed = parse(url)
  if (parsed === null) {
    return url
  }
  const host = parsed.host.toLowerCase().replace(/^www\./, '')
  const path = parsed.pathname.replace(/\/+$/, '')
  return `${parsed.protocol}//${host}${path}${parsed.search}`
}

/** http(s) URLs in free text; trailing punctuation is not part of them. */
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/gi

function urlsIn(note: string): string[] {
  return [...note.matchAll(URL_IN_TEXT)].map(match => match[0].replace(/[.,;:!?'")\]}]+$/, ''))
}

/**
 * The idea's references: the explicit ones first, then the URLs lifted from the note in
 * order, deduped by normalised URL (the first wins), at most REFERENCES_MAX (S2). Explicit
 * ones were validated by the payload schema; a note URL that is not http(s) or is too long
 * is skipped.
 */
export function extractReferences(note: string, references: readonly { url: string, title?: string | null }[]): ExtractedReference[] {
  const seen = new Set<string>()
  const out: ExtractedReference[] = []
  const candidates = [
    ...references.map(ref => ({ url: ref.url.trim(), title: ref.title?.trim() || null })),
    ...urlsIn(note).map(url => ({ url, title: null }))
  ]
  for (const { url, title } of candidates) {
    if (out.length >= REFERENCES_MAX) {
      break
    }
    if (url.length > REFERENCE_URL_MAX || !isHttpUrl(url)) {
      continue
    }
    const key = normalizeUrl(url)
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push({ url, kind: referenceKind(url), title: title?.slice(0, REFERENCE_TITLE_MAX) ?? null, timestampSeconds: youtubeTimestamp(url) })
  }
  return out
}
