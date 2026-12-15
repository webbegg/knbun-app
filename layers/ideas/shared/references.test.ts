import { describe, expect, it } from 'vitest'
import { extractReferences, isHttpUrl, referenceKind, youtubeTimestamp } from './references'

describe('referenceKind (S2 host table)', () => {
  it.each([
    ['https://www.youtube.com/watch?v=abc', 'video'],
    ['https://youtube.com/watch?v=abc', 'video'],
    ['https://m.youtube.com/watch?v=abc', 'video'],
    ['https://youtu.be/abc', 'video'],
    ['https://vimeo.com/123', 'video'],
    ['https://open.spotify.com/episode/xyz', 'podcast'],
    ['https://open.spotify.com/track/xyz', 'article'],
    ['https://podcasts.apple.com/us/podcast/x/id1', 'podcast'],
    ['https://overcast.fm/+abc', 'podcast'],
    ['https://pca.st/abc', 'podcast'],
    ['https://github.com/acme/app', 'repo'],
    ['https://gitlab.com/acme/app', 'repo'],
    ['https://example.com/post', 'article'],
    ['http://notgithub.com/x', 'article']
  ] as const)('%s is %s', (url, kind) => {
    expect(referenceKind(url)).toBe(kind)
  })
})

describe('youtubeTimestamp', () => {
  it('reads t= and start= in seconds or h/m/s', () => {
    expect(youtubeTimestamp('https://youtu.be/abc?t=90')).toBe(90)
    expect(youtubeTimestamp('https://www.youtube.com/watch?v=abc&t=1m30s')).toBe(90)
    expect(youtubeTimestamp('https://www.youtube.com/watch?v=abc&t=1h2m3s')).toBe(3723)
    expect(youtubeTimestamp('https://www.youtube.com/embed/abc?start=42')).toBe(42)
    expect(youtubeTimestamp('https://www.youtube.com/watch?v=abc&t=45s')).toBe(45)
  })

  it('is null without one, for a bad one, or off YouTube', () => {
    expect(youtubeTimestamp('https://youtu.be/abc')).toBeNull()
    expect(youtubeTimestamp('https://youtu.be/abc?t=soon')).toBeNull()
    expect(youtubeTimestamp('https://vimeo.com/1?t=90')).toBeNull()
  })
})

describe('isHttpUrl', () => {
  it('accepts http and https only', () => {
    expect(isHttpUrl('https://example.com')).toBe(true)
    expect(isHttpUrl('http://example.com/a')).toBe(true)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl('ftp://example.com/file')).toBe(false)
    expect(isHttpUrl('file:///etc/passwd')).toBe(false)
    expect(isHttpUrl('not a url')).toBe(false)
  })
})

describe('extractReferences (S2)', () => {
  it('keeps the explicit ones first, then lifts the note\'s URLs in order', () => {
    const refs = extractReferences(
      'Look at https://example.com/a, and https://youtu.be/v?t=30 (great talk).',
      [{ url: 'https://github.com/acme/app', title: 'The repo' }]
    )
    expect(refs).toEqual([
      { url: 'https://github.com/acme/app', kind: 'repo', title: 'The repo', timestampSeconds: null },
      { url: 'https://example.com/a', kind: 'article', title: null, timestampSeconds: null },
      { url: 'https://youtu.be/v?t=30', kind: 'video', title: null, timestampSeconds: 30 }
    ])
  })

  it('dedupes by normalised URL, keeping the first (and its title)', () => {
    const refs = extractReferences(
      'Again https://WWW.Example.com/a/ and https://example.com/a#part and http://example.com/b',
      [{ url: 'https://example.com/a', title: 'A' }]
    )
    expect(refs.map(r => [r.url, r.title])).toEqual([['https://example.com/a', 'A'], ['http://example.com/b', null]])
  })

  it('keeps at most 10 after extraction, explicit ones first', () => {
    const explicit = Array.from({ length: 8 }, (_, i) => ({ url: `https://example.com/x${i}` }))
    const note = Array.from({ length: 6 }, (_, i) => `https://example.com/n${i}`).join(' ')
    const refs = extractReferences(note, explicit)
    expect(refs).toHaveLength(10)
    expect(refs.map(r => r.url)).toEqual([...explicit.map(r => r.url), 'https://example.com/n0', 'https://example.com/n1'])
  })

  it('never lifts a non-http URL from the note, nor one over 2000 characters', () => {
    const long = `https://example.com/${'a'.repeat(2000)}`
    expect(extractReferences(`ftp://example.com/f javascript:alert(1) mailto:a@b.c ${long}`, [])).toEqual([])
  })
})
