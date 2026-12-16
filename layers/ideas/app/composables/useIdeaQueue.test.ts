import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOREIGN_MESSAGE, NETWORK_MESSAGE, queueKey } from '#layers/ideas/app/utils/capture-queue'
import { drainOnline, ideaQueue } from './useIdeaQueue'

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
  let reject!: (reason: unknown) => void
  const promise = new Promise<unknown>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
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

  it('refuses to delete a note in flight, which would still become an idea, and deletes it once it is back (backlog C4)', async () => {
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    const store = ideaQueue(freshSlug())
    const first = store.save({ note: 'one', references: [] })
    await flush()
    const key = store.view.state.items[0]!.clientKey
    expect(store.remove(key)).toEqual({ ok: false, message: expect.stringContaining('being sent') })
    expect(store.view.state.items.map(i => i.clientKey)).toEqual([key])
    gate.reject(network())
    await first
    expect(store.remove(key)).toEqual({ ok: true, message: null })
    expect(store.view.state.items).toEqual([])
  })

  it('deletes a note whose request was given up on, warning that it may still arrive (backlog C4, review R4-001)', async () => {
    vi.useFakeTimers()
    capture.mockImplementationOnce(() => new Promise(() => {}))
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    await saving
    const key = store.view.state.items[0]!.clientKey
    expect(store.remove(key)).toMatchObject({ ok: false })
    // Released after three timeouts: no longer out, but it may still land.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(store.remove(key)).toEqual({ ok: true, message: expect.stringContaining('may still') })
    expect(store.view.state.items).toEqual([])
  }, 2000)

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

  it('adopts a queue with no owner (written before owners existed): it is sent and stamped with the signed-in user', async () => {
    const slug = freshSlug()
    stored(slug, undefined, ['old', 'older'])
    capture.mockRejectedValueOnce(network())
    const store = ideaQueue(slug)
    await store.drain()
    expect(sentNotes()).toEqual(['old'])
    expect(JSON.parse(data.get(queueKey(slug))!)).toMatchObject({ owner: 'user-a' })
    capture.mockResolvedValue({})
    await store.drain()
    expect(sentNotes()).toEqual(['old', 'old', 'older'])
    expect(store.view.state.items).toEqual([])
  })

  it('does not adopt an ownerless queue while nobody is signed in', async () => {
    const slug = freshSlug()
    stored(slug, undefined, ['old'])
    user = null
    const store = ideaQueue(slug)
    await store.drain()
    expect(capture).not.toHaveBeenCalled()
    expect(JSON.parse(data.get(queueKey(slug))!).owner).toBeUndefined()
  })

  it('lets a person delete another account\'s notes from the capture box, then capture', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['private', 'also private'])
    user = { id: 'user-b' }
    const store = ideaQueue(slug)
    expect(await store.save({ note: 'mine', references: [] })).toEqual({ ok: false, message: FOREIGN_MESSAGE })
    store.clear()
    expect(store.view.state.items).toEqual([])
    expect(data.has(queueKey(slug))).toBe(false)
    expect(await store.save({ note: 'mine', references: [] })).toMatchObject({ ok: true, sent: true })
    expect(sentNotes()).toEqual(['mine'])
  })

  it('never deletes a person\'s own notes: not while signed out, not once the owner is back (round-2 R4-001)', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['my unsent note'])
    user = null
    const store = ideaQueue(slug)
    store.clear()
    expect(store.view.state.items.map(i => i.note)).toEqual(['my unsent note'])
    user = { id: 'user-a' }
    store.clear()
    expect(JSON.parse(data.get(queueKey(slug))!).items).toHaveLength(1)
    await store.drain()
    expect(sentNotes()).toEqual(['my unsent note'])
  })

  it('never deletes a note one by one while signed out; the owner can once back', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['my unsent note', 'another'])
    user = null
    const store = ideaQueue(slug)
    store.remove('key-1')
    expect(store.view.state.items.map(i => i.note)).toEqual(['my unsent note', 'another'])
    user = { id: 'user-a' }
    store.remove('key-1')
    expect(store.view.state.items.map(i => i.note)).toEqual(['another'])
  })

  it('lets a signed-in user delete a note from a queue with no owner, adopting it; never while signed out', () => {
    const slug = freshSlug()
    stored(slug, undefined, ['old note', 'older note'])
    user = null
    const store = ideaQueue(slug)
    store.remove('key-1')
    expect(store.view.state.items).toHaveLength(2)
    user = { id: 'user-a' }
    store.remove('key-1')
    expect(JSON.parse(data.get(queueKey(slug))!)).toMatchObject({ owner: 'user-a', items: [{ note: 'older note' }] })
  })

  it('lets another account delete a foreign note one by one, unread', () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['private', 'also private'])
    user = { id: 'user-b' }
    const store = ideaQueue(slug)
    store.remove('key-1')
    expect(store.view.state.items.map(i => i.clientKey)).toEqual(['key-2'])
  })

  it('words the refusal so a person knows the way out', () => {
    expect(FOREIGN_MESSAGE).toBe('Saved notes from another account are waiting on this device. Delete them to capture here.')
  })
})

describe('ideaQueue: a request held past the timeout (R4-001, round 2)', () => {
  it('refuses an edit until the abandoned request settles; a late success removes the note and the edit becomes a new note', async () => {
    vi.useFakeTimers()
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await saving).toMatchObject({ ok: true, sent: false })
    expect(store.view.draining).toBe(false)
    const key = store.view.state.items[0]!.clientKey
    const edit = await store.save({ note: 'one, edited', references: [] }, key)
    expect(edit).toEqual({ ok: false, message: expect.stringContaining('being sent') })
    expect(store.view.state.items).toMatchObject([{ clientKey: key, note: 'one' }])
    gate.resolve({})
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.state.items).toEqual([])
    expect(await store.save({ note: 'one, edited', references: [] }, key)).toMatchObject({ ok: true, sent: true })
    expect(sentNotes()).toEqual(['one', 'one, edited'])
    expect(capture.mock.calls[1]![0].payload.clientKey).not.toBe(key)
  }, 2000)

  it('allows the edit once the abandoned request fails, keeping the note\'s key', async () => {
    vi.useFakeTimers()
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    await saving
    const key = store.view.state.items[0]!.clientKey
    gate.reject(network())
    await vi.advanceTimersByTimeAsync(0)
    capture.mockRejectedValue(network())
    const edit = await store.save({ note: 'one, edited', references: [] }, key)
    expect(edit).toMatchObject({ ok: true })
    expect(store.view.state.items).toMatchObject([{ clientKey: key, note: 'one, edited' }])
  }, 2000)
})

describe('ideaQueue: a request that is still out (follow-up R3-001)', () => {
  it('resends a note whose abandoned request is still out with the same key, and settles both answers', async () => {
    vi.useFakeTimers()
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    await saving
    const key = store.view.state.items[0]!.clientKey
    await store.drain()
    expect(capture.mock.calls.map(([call]) => call.payload.clientKey)).toEqual([key, key])
    expect(store.view.state.items).toEqual([])
    gate.resolve({})
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.state.items).toEqual([])
    expect(capture).toHaveBeenCalledTimes(2)
  }, 2000)

  it('releases a request that never settles after a minute: the edit goes out as a new note, so a late answer cannot drop it', async () => {
    vi.useFakeTimers()
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    capture.mockRejectedValueOnce(network())
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    await saving
    const key = store.view.state.items[0]!.clientKey
    expect(await store.save({ note: 'one, edited', references: [] }, key)).toMatchObject({ ok: false })
    await vi.advanceTimersByTimeAsync(40_000)
    expect(await store.save({ note: 'one, edited', references: [] }, key)).toMatchObject({ ok: true, sent: false })
    expect(store.view.state.items.map(i => i.note)).toEqual(['one, edited'])
    expect(store.view.state.items[0]!.clientKey).not.toBe(key)
    gate.resolve({})
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.state.items.map(i => i.note)).toEqual(['one, edited'])
  }, 2000)
})

describe('ideaQueue: a released request and its resends (round 2)', () => {
  it('keeps treating the key as unanswered when a resend fails: only the released request\'s own answer clears it', async () => {
    vi.useFakeTimers()
    const gate = deferred()
    capture.mockImplementationOnce(() => gate.promise)
    capture.mockRejectedValue(network())
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(60_000)
    await saving
    const key = store.view.state.items[0]!.clientKey
    await store.drain()
    expect(capture).toHaveBeenCalledTimes(2)
    await store.save({ note: 'one, edited', references: [] }, key)
    expect(store.view.state.items[0]!.clientKey).not.toBe(key)
    gate.resolve({})
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.state.items.map(i => i.note)).toEqual(['one, edited'])
  }, 2000)

  it('keeps the key unanswered until every released request for it has answered', async () => {
    vi.useFakeTimers()
    const first = deferred()
    const second = deferred()
    capture.mockImplementationOnce(() => first.promise)
    capture.mockImplementationOnce(() => second.promise)
    capture.mockRejectedValue(network())
    const store = ideaQueue(freshSlug())
    const saving = store.save({ note: 'one', references: [] })
    await vi.advanceTimersByTimeAsync(20_000)
    await saving
    const key = store.view.state.items[0]!.clientKey
    const draining = store.drain()
    await vi.advanceTimersByTimeAsync(20_000)
    await draining
    // Both requests for the key are released, neither has answered.
    await vi.advanceTimersByTimeAsync(40_000)
    first.reject(network())
    await vi.advanceTimersByTimeAsync(0)
    await store.save({ note: 'one, edited', references: [] }, key)
    expect(store.view.state.items.map(i => i.note)).toEqual(['one, edited'])
    expect(store.view.state.items[0]!.clientKey).not.toBe(key)
    second.resolve({})
    await vi.advanceTimersByTimeAsync(0)
    expect(store.view.state.items.map(i => i.note)).toEqual(['one, edited'])
  }, 2000)

  it('replaces a released note in a full queue without refusing the edit', async () => {
    vi.useFakeTimers()
    const slug = freshSlug()
    const store = ideaQueue(slug)
    capture.mockImplementationOnce(() => new Promise(() => {}))
    capture.mockRejectedValue(network())
    const first = store.save({ note: 'n0', references: [] })
    await vi.advanceTimersByTimeAsync(60_000)
    await first
    for (let i = 1; i < 20; i++) await store.save({ note: `n${i}`, references: [] })
    expect(store.view.state.items).toHaveLength(20)
    const key = store.view.state.items[0]!.clientKey
    expect(await store.save({ note: 'n0, edited', references: [] }, key)).toMatchObject({ ok: true })
    expect(store.view.state.items).toHaveLength(20)
    expect(store.view.state.items.at(-1)!.note).toBe('n0, edited')
  }, 2000)
})

describe('ideaQueue: another tab wrote while this one could not save (R4-002)', () => {
  const notesInStorage = (slug: string) => (JSON.parse(data.get(queueKey(slug))!) as { items: { note: string }[] }).items.map(i => i.note)

  it('keeps the other tab\'s notes when writes recover: storage order first, then this tab\'s new notes', async () => {
    const slug = freshSlug()
    failWrites = 'set'
    capture.mockRejectedValue(network())
    const store = ideaQueue(slug)
    await store.save({ note: 'X', references: [] })
    expect(store.view.unsaved).toBe(true)
    stored(slug, 'user-a', ['Y'])
    for (const handler of storageHandlers) handler({ key: queueKey(slug) })
    expect(store.view.state.items.map(i => i.note)).toEqual(['X'])
    failWrites = 'none'
    await store.drain()
    expect(notesInStorage(slug)).toEqual(['Y', 'X'])
    expect(store.view.state.items.map(i => i.note)).toEqual(['Y', 'X'])
    expect(store.view.unsaved).toBe(false)
  })

  it('never re-adds a note this tab sent while it could not save', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['K'])
    const store = ideaQueue(slug)
    failWrites = 'all'
    await store.drain()
    expect(sentNotes()).toEqual(['K'])
    expect(store.view.unsaved).toBe(true)
    expect(data.get(queueKey(slug))).toContain('K')
    failWrites = 'none'
    capture.mockRejectedValue(network())
    await store.save({ note: 'Z', references: [] })
    expect(notesInStorage(slug)).toEqual(['Z'])
  })

  it('never overwrites another account\'s notes stored meanwhile: this tab keeps its own in memory (follow-up R1-001)', async () => {
    const slug = freshSlug()
    failWrites = 'set'
    capture.mockRejectedValue(network())
    const store = ideaQueue(slug)
    await store.save({ note: 'X', references: [] })
    stored(slug, 'user-b', ['B private'])
    failWrites = 'none'
    await store.drain()
    expect(notesInStorage(slug)).toEqual(['B private'])
    expect(JSON.parse(data.get(queueKey(slug))!).owner).toBe('user-b')
    expect(store.view.state.items.map(i => i.note)).toEqual(['X'])
    expect(store.view.unsaved).toBe(true)
  })

  it('never re-adds a note this tab deleted while it could not save', async () => {
    const slug = freshSlug()
    stored(slug, 'user-a', ['K', 'L'])
    const store = ideaQueue(slug)
    failWrites = 'all'
    store.remove('key-1')
    expect(store.view.unsaved).toBe(true)
    failWrites = 'none'
    capture.mockRejectedValue(network())
    await store.save({ note: 'Z', references: [] })
    expect(notesInStorage(slug)).toEqual(['L', 'Z'])
  })
})

describe('ideaQueue: a save that joins a drain that has already finished (R3-001a)', () => {
  it('still sends the note and reports it sent', async () => {
    const store = ideaQueue(freshSlug())
    const idle = store.drain()
    const result = await store.save({ note: 'one', references: [] })
    await idle
    expect(sentNotes()).toEqual(['one'])
    expect(result).toMatchObject({ ok: true, sent: true })
  })
})

describe('ideaQueue: the online handler (R3-001c)', () => {
  it('builds the store inside the app context, where the session lives', async () => {
    let inContext = false
    vi.stubGlobal('useUserSession', () => {
      if (!inContext) throw new Error('A composable was called outside the Nuxt context')
      return { user: { value: user } }
    })
    const app = {
      runWithContext: <T>(run: () => T): T => {
        inContext = true
        try {
          return run()
        } finally {
          inContext = false
        }
      }
    }
    const slug = freshSlug()
    stored(slug, 'user-a', ['waiting'])
    drainOnline(app, slug)
    await flush()
    expect(sentNotes()).toEqual(['waiting'])
  })

  it('does nothing without a workspace in the route', () => {
    const app = { runWithContext: vi.fn() }
    drainOnline(app, undefined)
    drainOnline(app, '')
    drainOnline(app, ['a'])
    expect(app.runWithContext).not.toHaveBeenCalled()
  })
})
