import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOREIGN_MESSAGE, NETWORK_MESSAGE, queueKey } from '#layers/ideas/app/utils/capture-queue'
import { ideaQueue } from './useIdeaQueue'

// The real `ideaQueue(slug)` store, over a stubbed `localStorage`, `IdeasApi` and session. The
// composable reads Nuxt's auto-imports, so the few it needs are stubbed as globals.

type Payload = { note: string, clientKey: string, references: unknown[] }
type CaptureCall = { params: { slug: string }, payload: Payload }

let slugCounter = 0
const freshSlug = () => `ws-${++slugCounter}`

let user: { id: string } | null
let data: Map<string, string>
let failWrites: 'none' | 'set' | 'all'
let capture: ReturnType<typeof vi.fn<(call: CaptureCall) => Promise<unknown>>>
let storageHandlers: ((event: { key: string | null }) => void)[]

const network = () => Object.assign(new Error('fetch failed'), {})
const stored = (slug: string, owner: string | undefined, notes: string[]) => data.set(queueKey(slug), JSON.stringify({
  ...owner !== undefined && { owner },
  items: notes.map((note, i) => ({ clientKey: `key-${i + 1}`, note, references: [], status: 'waiting' }))
}))
const sentNotes = () => capture.mock.calls.map(([call]) => call.payload.note)
const deferred = () => {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const flush = () => new Promise<void>(done => setTimeout(done, 0))

beforeEach(() => {
  user = { id: 'user-a' }
  data = new Map()
  failWrites = 'none'
  storageHandlers = []
  capture = vi.fn(async () => ({}))
  vi.stubGlobal('reactive', <T extends object>(value: T) => value)
  vi.stubGlobal('useApiClient', () => ({ ideas: { capture } }))
  vi.stubGlobal('useUserSession', () => ({
    user: {
      get value() {
        return user
      }
    }
  }))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failWrites !== 'none') throw new Error('QuotaExceededError')
      data.set(key, value)
    },
    removeItem: (key: string) => {
      if (failWrites === 'all') throw new Error('QuotaExceededError')
      data.delete(key)
    }
  })
  vi.stubGlobal('addEventListener', (type: string, handler: (event: { key: string | null }) => void) => {
    if (type === 'storage') storageHandlers.push(handler)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ideaQueue: storage that refuses writes (B1)', () => {
  it('sends a note once and reports it sent when the quota refuses the save', async () => {
    failWrites = 'set'
    const store = ideaQueue(freshSlug())
    const result = await store.save({ note: 'one', references: [] })
    expect(sentNotes()).toEqual(['one'])
    expect(result).toMatchObject({ ok: true, sent: true })
  })

  it('reports an unsent note as unsaved and keeps it in memory, then sends it later', async () => {
    failWrites = 'set'
    capture.mockRejectedValueOnce(network())
    const store = ideaQueue(freshSlug())
    const result = await store.save({ note: 'one', references: [] })
    expect(result).toMatchObject({ ok: true, sent: false, unsaved: true })
    expect(store.view.unsaved).toBe(true)
    expect(store.view.state.items.map(i => i.note)).toEqual(['one'])
    await store.drain()
    expect(sentNotes()).toEqual(['one', 'one'])
    expect(store.view.state.items).toEqual([])
  })

  it('sends two stored notes exactly once each when every write fails, and ends', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['one', 'two'])
    failWrites = 'all'
    let calls = 0
    capture.mockImplementation(async () => {
      if (++calls > 10) throw network()
      return {}
    })
    await ideaQueue(slug).drain()
    expect(sentNotes()).toEqual(['one', 'two'])
  }, 2000)
})

describe('ideaQueue: a send that never settles (R4-001)', () => {
  it('releases the drain after the timeout and keeps the note with the unreachable message', async () => {
    vi.useFakeTimers()
    capture.mockImplementationOnce(() => new Promise(() => {}))
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await saving).toMatchObject({ ok: true, sent: false })
    expect(store.view.draining).toBe(false)
    expect(store.view.state.items).toMatchObject([{ note: 'one', status: 'waiting', message: NETWORK_MESSAGE }])
    await store.drain()
    expect(sentNotes()).toEqual(['one', 'one'])
    expect(store.view.state.items).toEqual([])
  }, 2000)
})

describe('ideaQueue: another tab (R4-003a)', () => {
  it('follows a write to its own key and ignores other keys', () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['one'])
    const store = ideaQueue(slug)
    expect(store.view.state.items).toHaveLength(1)
    stored(slug, 'user-a', ['one', 'two'])
    for (const handler of storageHandlers) handler({ key: 'knbun:idea-queue:other' })
    expect(store.view.state.items).toHaveLength(1)
    for (const handler of storageHandlers) handler({ key: queueKey(slug) })
    expect(store.view.state.items.map(i => i.note)).toEqual(['one', 'two'])
  })
})

describe('ideaQueue: edit and save during a drain (R4-003b, R4-003c)', () => {
  it('refuses an edit of a note in flight instead of losing it, and re-queues it as a new note afterwards', async () => {
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    const store = ideaQueue(freshSlug())
    const first = store.save({ note: 'one', references: [] })
    await flush()
    const key = store.view.state.items[0]!.clientKey
    const edit = await store.save({ note: 'one, edited', references: [] }, key)
    expect(edit.ok).toBe(false)
    gate.resolve({})
    await first
    expect(sentNotes()).toEqual(['one'])
    expect(store.view.state.items).toEqual([])
    // The form still holds the text; saving it again makes a new note with a fresh key.
    expect(await store.save({ note: 'one, edited', references: [] }, key)).toMatchObject({ ok: true, sent: true })
    expect(sentNotes()).toEqual(['one', 'one, edited'])
    expect(capture.mock.calls[1]![0].payload.clientKey).not.toBe(key)
  })

  it('reports a save made during a drain as sent once that drain sends it', async () => {
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    const store = ideaQueue(freshSlug())
    const first = store.save({ note: 'one', references: [] })
    await flush()
    const second = store.save({ note: 'two', references: [] })
    await flush()
    gate.resolve({})
    expect(await first).toMatchObject({ ok: true, sent: true })
    expect(await second).toMatchObject({ ok: true, sent: true })
    expect(sentNotes()).toEqual(['one', 'two'])
  })
})

describe('ideaQueue: whose notes they are (R1-001)', () => {
  it('sends nothing for notes owned by another account and keeps them', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['private'])
    user = { id: 'user-b' }
    const store = ideaQueue(slug)
    await store.drain()
    expect(capture).not.toHaveBeenCalled()
    expect(store.view.state.items).toHaveLength(1)
    expect(data.get(queueKey(slug))).toContain('private')
  })

  it('refuses a new note from another account while the first one\'s notes wait', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['private'])
    user = { id: 'user-b' }
    const result = await ideaQueue(slug).save({ note: 'mine', references: [] })
    expect(result).toEqual({ ok: false, message: FOREIGN_MESSAGE })
    expect(capture).not.toHaveBeenCalled()
  })

  it('sends the owner\'s notes, and stamps new notes with the owner', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['one'])
    const store = ideaQueue(slug)
    await store.drain()
    expect(sentNotes()).toEqual(['one'])
    capture.mockRejectedValueOnce(network())
    await store.save({ note: 'two', references: [] })
    expect(JSON.parse(data.get(queueKey(slug))!)).toMatchObject({ owner: 'user-a' })
  })

  it('sends nothing when the queue has no owner (written before owners existed)', async () => {
    const slug = freshSlug()
    stored(slug, undefined, ['old'])
    await ideaQueue(slug).drain()
    expect(capture).not.toHaveBeenCalled()
  })
})
