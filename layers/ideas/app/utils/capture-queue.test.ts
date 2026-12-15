import { describe, expect, it } from 'vitest'
import {
  QUEUE_MAX, QUEUE_FULL_MESSAGE, NETWORK_MESSAGE, BUSY_MESSAGE, LOGIN_MESSAGE,
  addNote, cap, editNote, emptyQueue, failed, isForeign, queueAccess, loadQueue, mergeQueues, ownedByOther, withOwner, next, queueKey, refused, removeNote, saveQueue, sendResult, sent, waitingLabel, waitingCount
} from './capture-queue'
import type { QueueState, QueueStorage } from './capture-queue'

const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const draft = (note: string) => ({ note, references: [] })

/** A queue of notes `n1`, `n2`, ... with keys `key(1)`, `key(2)`, ... */
function queueOf(count: number): QueueState {
  let state = emptyQueue()
  for (let i = 1; i <= count; i++) {
    const added = addNote(state, draft(`n${i}`), key(i))
    if (!added.ok) throw new Error('queue unexpectedly full')
    state = added.state
  }
  return state
}

function addNoteOrThrow(state: QueueState, note: string, clientKey: string): QueueState {
  const added = addNote(state, draft(note), clientKey)
  if (!added.ok) throw new Error('refused')
  return added.state
}

const memoryStorage = (initial: Record<string, string> = {}): QueueStorage & { data: Map<string, string> } => {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v) },
    removeItem: (k) => { data.delete(k) }
  }
}

describe('captureQueue: add and next', () => {
  it('sends notes in the order they were added', () => {
    let state = queueOf(3)
    const order: string[] = []
    for (let item = next(state); item; item = next(state)) {
      order.push(item.note)
      state = sent(state, item.clientKey)
    }
    expect(order).toEqual(['n1', 'n2', 'n3'])
    expect(state.items).toEqual([])
  })

  it('keeps the clientKey the note was added with', () => {
    expect(next(queueOf(2))).toMatchObject({ note: 'n1', clientKey: key(1) })
  })

  it('trims the note and refuses an empty one', () => {
    const added = addNote(emptyQueue(), draft('  hello  '), key(1))
    expect(added.ok && added.state.items[0]?.note).toBe('hello')
    expect(addNote(emptyQueue(), draft('   '), key(1))).toEqual({ ok: false, reason: 'empty', message: 'Write a note' })
  })

  it('does not add the same clientKey twice', () => {
    const state = queueOf(1)
    const again = addNote(state, draft('other'), key(1))
    expect(again.ok && again.state.items.map(i => i.note)).toEqual(['n1'])
  })

  it('has nothing to send from an empty queue', () => {
    expect(next(emptyQueue())).toBeNull()
  })
})

describe('captureQueue: cap', () => {
  it('holds at most 20 notes and says so instead of dropping one', () => {
    const state = queueOf(QUEUE_MAX)
    expect(QUEUE_MAX).toBe(20)
    expect(cap(state)).toEqual({ full: true, room: 0 })
    expect(addNote(state, draft('one more'), key(99))).toEqual({ ok: false, reason: 'full', message: QUEUE_FULL_MESSAGE })
    expect(state.items).toHaveLength(20)
  })

  it('frees room once a note is sent', () => {
    const state = sent(queueOf(QUEUE_MAX), key(1))
    expect(cap(state)).toEqual({ full: false, room: 1 })
    expect(addNote(state, draft('fits'), key(99)).ok).toBe(true)
  })
})

describe('captureQueue: failures keep the note', () => {
  it('keeps it after a network failure, with the unreachable message and the same clientKey', () => {
    const state = failed(queueOf(2), key(1), { kind: 'network' })
    expect(state.items.map(i => i.clientKey)).toEqual([key(1), key(2)])
    expect(state.items[0]).toMatchObject({ status: 'waiting', message: 'Not sent: knbun is unreachable. Your note is saved on this device.' })
    expect(NETWORK_MESSAGE).toBe('Not sent: knbun is unreachable. Your note is saved on this device.')
    expect(next(state)?.clientKey).toBe(key(1))
  })

  it('keeps it after a 429, with the busy message', () => {
    const state = failed(queueOf(1), key(1), { kind: 'status', status: 429 })
    expect(state.items[0]).toMatchObject({ status: 'waiting', message: 'Not sent yet: knbun is busy. Your note is saved on this device.' })
    expect(BUSY_MESSAGE).toBe('Not sent yet: knbun is busy. Your note is saved on this device.')
  })

  it.each([500, 502, 503])('keeps it after a %i, with the busy message', (status) => {
    const state = failed(queueOf(1), key(1), { kind: 'status', status })
    expect(state.items[0]).toMatchObject({ status: 'waiting', message: BUSY_MESSAGE })
  })

  it('keeps it after a 401, asking to log in again', () => {
    const state = failed(queueOf(1), key(1), { kind: 'status', status: 401 })
    expect(state.items[0]).toMatchObject({ status: 'waiting', message: 'Log in again to send your saved notes.' })
    expect(LOGIN_MESSAGE).toBe('Log in again to send your saved notes.')
    expect(next(state)?.clientKey).toBe(key(1))
  })

  it('clears the message once the note is sent', () => {
    const state = failed(queueOf(1), key(1), { kind: 'network' })
    expect(sent(state, key(1)).items).toEqual([])
  })

  it('ignores a failure for a note that is no longer queued', () => {
    const state = queueOf(1)
    expect(failed(state, key(9), { kind: 'network' })).toEqual(state)
  })
})

describe('captureQueue: refusal', () => {
  it('keeps a refused note with its error', () => {
    const state = refused(queueOf(1), key(1), 'Use at most 4000 characters')
    expect(state.items[0]).toMatchObject({ status: 'refused', message: 'Use at most 4000 characters' })
  })

  it('does not block the notes after it (a refusal is about that note alone), and keeps the order of the rest', () => {
    let state = refused(queueOf(3), key(1), 'Use an http or https link')
    expect(next(state)?.clientKey).toBe(key(2))
    state = sent(state, key(2))
    expect(next(state)?.clientKey).toBe(key(3))
    state = sent(state, key(3))
    expect(next(state)).toBeNull()
    expect(state.items.map(i => i.clientKey)).toEqual([key(1)])
  })

  it('keeps the refused note until it is edited, which makes it sendable again with its clientKey', () => {
    const state = editNote(refused(queueOf(1), key(1), 'Write a note'), key(1), draft('fixed'))
    expect(state.items[0]).toMatchObject({ note: 'fixed', status: 'waiting', clientKey: key(1) })
    expect(state.items[0]?.message).toBeUndefined()
    expect(next(state)?.clientKey).toBe(key(1))
  })

  it('keeps the refused note until it is deleted', () => {
    const state = removeNote(refused(queueOf(2), key(1), 'Write a note'), key(1))
    expect(state.items.map(i => i.clientKey)).toEqual([key(2)])
  })

  it('counts a refused note as unsent, but not as waiting to be sent automatically', () => {
    const state = refused(queueOf(3), key(1), 'bad')
    expect(waitingCount(state)).toBe(2)
  })
})

describe('captureQueue: duplicate sends', () => {
  it('resends with the same clientKey and counts a 200 as sent', () => {
    // The first send reached the server but the answer was lost: a network failure.
    let state = failed(queueOf(1), key(1), { kind: 'network' })
    const resend = next(state)
    expect(resend?.clientKey).toBe(key(1))
    // The server found the stored idea by that key and answered 200.
    state = sendResult(state, key(1), { kind: 'status', status: 200 })
    expect(state.items).toEqual([])
  })

  it('counts a 201 as sent too', () => {
    expect(sendResult(queueOf(1), key(1), { kind: 'status', status: 201 }).items).toEqual([])
  })

  it('removes only the note with that clientKey, and a repeated "sent" changes nothing', () => {
    const once = sent(queueOf(3), key(2))
    expect(once.items.map(i => i.clientKey)).toEqual([key(1), key(3)])
    expect(sent(once, key(2))).toEqual(once)
  })

  it('does not queue a second copy when a note with the same clientKey is added again', () => {
    const state = failed(queueOf(1), key(1), { kind: 'network' })
    const again = addNote(state, draft('n1'), key(1))
    expect(again.ok && again.state.items).toHaveLength(1)
  })
})

describe('captureQueue: send results', () => {
  it.each([
    [{ kind: 'network' }, 'waiting', NETWORK_MESSAGE],
    [{ kind: 'status', status: 429 }, 'waiting', BUSY_MESSAGE],
    [{ kind: 'status', status: 503 }, 'waiting', BUSY_MESSAGE],
    [{ kind: 'status', status: 401 }, 'waiting', LOGIN_MESSAGE],
    [{ kind: 'status', status: 400, message: 'Write a note' }, 'refused', 'Write a note']
  ] as const)('maps %j to %s', (result, status, message) => {
    expect(sendResult(queueOf(1), key(1), result).items[0]).toMatchObject({ status, message })
  })

  it('refuses with a plain message when a 400 carries none', () => {
    expect(sendResult(queueOf(1), key(1), { kind: 'status', status: 400 }).items[0]).toMatchObject({ status: 'refused', message: 'knbun did not accept this note.' })
  })
})

describe('captureQueue: waiting count', () => {
  it('says how many notes are waiting to send', () => {
    expect(waitingLabel(emptyQueue())).toBeNull()
    expect(waitingLabel(queueOf(1))).toBe('1 note waiting to send')
    expect(waitingLabel(queueOf(3))).toBe('3 notes waiting to send')
  })
})

describe('captureQueue: storage adapter', () => {
  it('keys the queue by workspace slug', () => {
    expect(queueKey('acme')).toBe('knbun:idea-queue:acme')
  })

  it('round-trips the state through storage', () => {
    const storage = memoryStorage()
    const state = failed(refused(queueOf(3), key(1), 'bad'), key(2), { kind: 'network' })
    expect(saveQueue(storage, 'acme', state)).toBe(true)
    expect(storage.data.has('knbun:idea-queue:acme')).toBe(true)
    expect(loadQueue(storage, 'acme')).toEqual(state)
    expect(loadQueue(storage, 'other')).toEqual(emptyQueue())
  })

  it('removes the entry when the queue is empty', () => {
    const storage = memoryStorage({ [queueKey('acme')]: '{}' })
    saveQueue(storage, 'acme', emptyQueue())
    expect(storage.data.has(queueKey('acme'))).toBe(false)
  })

  it('starts empty from damaged data and drops malformed items and any far past the cap', () => {
    expect(loadQueue(memoryStorage({ [queueKey('acme')]: 'not json' }), 'acme')).toEqual(emptyQueue())
    const items = [
      { clientKey: key(1), note: 'ok', references: [], status: 'waiting' },
      { clientKey: 5, note: 'bad key' },
      { note: 'no key' },
      ...Array.from({ length: 30 }, (_, i) => ({ clientKey: key(100 + i), note: `x${i}`, references: [], status: 'waiting' }))
    ]
    const loaded = loadQueue(memoryStorage({ [queueKey('acme')]: JSON.stringify({ items }) }), 'acme')
    expect(loaded.items).toHaveLength(31)
    expect(loaded.items[0]?.clientKey).toBe(key(1))
    const flood = Array.from({ length: 100 }, (_, i) => ({ clientKey: key(1000 + i), note: `f${i}`, references: [], status: 'waiting' }))
    expect(loadQueue(memoryStorage({ [queueKey('acme')]: JSON.stringify({ items: flood }) }), 'acme').items).toHaveLength(2 * QUEUE_MAX)
  })

  it('reports false instead of throwing when storage refuses the write', () => {
    const storage: QueueStorage = { getItem: () => null, setItem: () => {
      throw new Error('quota')
    }, removeItem: () => {} }
    expect(saveQueue(storage, 'acme', queueOf(1))).toBe(false)
  })

  it('treats a storage that throws on read as empty', () => {
    const storage: QueueStorage = { getItem: () => {
      throw new Error('denied')
    }, setItem: () => {}, removeItem: () => {} }
    expect(loadQueue(storage, 'acme')).toEqual(emptyQueue())
  })
})

describe('captureQueue: merging with another tab\'s copy (R4-002)', () => {
  const notes = (state: QueueState) => state.items.map(i => i.note)
  const none = new Set<string>()

  it('puts storage first, then the notes only this tab has', () => {
    const stored = queueOf(2)
    const memory = addNote(emptyQueue(), draft('mine'), key(9))
    if (!memory.ok) throw new Error('refused')
    expect(notes(mergeQueues(memory.state, stored, none)!)).toEqual(['n1', 'n2', 'mine'])
  })

  it('lets this tab\'s copy win for a key both hold', () => {
    const edited = editNote(queueOf(2), key(1), draft('edited here'))
    expect(notes(mergeQueues(edited, queueOf(2), none)!)).toEqual(['edited here', 'n2'])
  })

  it('drops keys this tab sent or deleted, even though storage still holds them', () => {
    expect(notes(mergeQueues(emptyQueue(), queueOf(3), new Set([key(1), key(3)]))!)).toEqual(['n2'])
  })

  it('keeps the owner and stays within the cap', () => {
    expect(mergeQueues(withOwner(queueOf(1), 'user-a'), withOwner(queueOf(1), 'user-a'), none)?.owner).toBe('user-a')
    expect(mergeQueues(emptyQueue(), withOwner(queueOf(1), 'user-b'), none)?.owner).toBe('user-b')
    expect(mergeQueues(queueOf(QUEUE_MAX), queueOf(QUEUE_MAX), none)?.items).toHaveLength(QUEUE_MAX)
  })

  it('never drops another account\'s stored notes: with notes on both sides it cannot merge (follow-up R1-001)', () => {
    const mine = withOwner(addNoteOrThrow(emptyQueue(), 'mine', key(9)), 'user-a')
    expect(mergeQueues(mine, withOwner(queueOf(1), 'user-b'), none)).toBeNull()
  })

  it('merges with a side that has no owner and keeps the known owner', () => {
    const ownerless = addNoteOrThrow(emptyQueue(), 'mine', key(9))
    expect(mergeQueues(ownerless, withOwner(queueOf(1), 'user-b'), none)).toMatchObject({ owner: 'user-b', items: [{ note: 'n1' }, { note: 'mine' }] })
    expect(mergeQueues(withOwner(ownerless, 'user-a'), queueOf(1), none)).toMatchObject({ owner: 'user-a', items: [{ note: 'n1' }, { note: 'mine' }] })
  })

  it('writes this tab\'s notes over another owner\'s empty queue', () => {
    const mine = withOwner(addNoteOrThrow(emptyQueue(), 'mine', key(9)), 'user-a')
    expect(mergeQueues(mine, withOwner(emptyQueue(), 'user-b'), none)).toBe(mine)
  })

  it('keeps another account\'s stored notes when this tab has none left', () => {
    const merged = mergeQueues(withOwner(emptyQueue(), 'user-a'), withOwner(queueOf(2), 'user-b'), none)
    expect(merged).toMatchObject({ owner: 'user-b', items: [{ note: 'n1' }, { note: 'n2' }] })
  })

  it('never drops a note to fit the cap: the merged queue may go over it, and loading keeps it', () => {
    const mine = { items: Array.from({ length: 5 }, (_, i) => ({ clientKey: key(500 + i), note: `mine${i}`, references: [], status: 'waiting' as const })) }
    const merged = mergeQueues(mine, queueOf(QUEUE_MAX), none)!
    expect(merged.items).toHaveLength(QUEUE_MAX + 5)
    const storage = memoryStorage({})
    saveQueue(storage, 'acme', merged)
    expect(loadQueue(storage, 'acme').items).toHaveLength(QUEUE_MAX + 5)
    expect(cap(merged).full).toBe(true)
  })
})

describe('captureQueue: owner (R1-001)', () => {
  it('keeps the owner through every step and through storage', () => {
    const added = addNote(withOwner(emptyQueue(), 'user-a'), draft('one'), key(1))
    if (!added.ok) throw new Error('refused')
    const storage = memoryStorage()
    saveQueue(storage, 'acme', failed(added.state, key(1), { kind: 'network' }))
    expect(loadQueue(storage, 'acme').owner).toBe('user-a')
    expect(sent(added.state, key(1)).owner).toBe('user-a')
    expect(editNote(added.state, key(1), draft('two')).owner).toBe('user-a')
    expect(refused(added.state, key(1), 'no').owner).toBe('user-a')
  })

  it('calls a queue foreign unless it is the current user\'s; an empty queue is nobody\'s', () => {
    const mine = withOwner(queueOf(1), 'user-a')
    expect(isForeign(mine, 'user-a')).toBe(false)
    expect(isForeign(mine, 'user-b')).toBe(true)
    expect(isForeign(mine, null)).toBe(true)
    expect(isForeign(queueOf(1), 'user-a')).toBe(true)
    expect(isForeign(withOwner(emptyQueue(), 'user-a'), 'user-b')).toBe(false)
  })

  it('says notes are another account\'s only when a signed-in user is not their owner (round-2 R4-001)', () => {
    const mine = withOwner(queueOf(1), 'user-a')
    expect(ownedByOther(mine, 'user-b')).toBe(true)
    expect(ownedByOther(mine, 'user-a')).toBe(false)
    expect(ownedByOther(mine, null)).toBe(false)
    expect(ownedByOther(queueOf(1), 'user-a')).toBe(false)
    expect(ownedByOther(withOwner(emptyQueue(), 'user-a'), 'user-b')).toBe(false)
  })

  it('tells how a session may see the notes: its own, another account\'s, or locked while signed out; an unclaimed queue is the signed-in user\'s', () => {
    const mine = withOwner(queueOf(1), 'user-a')
    expect(queueAccess(mine, 'user-a')).toBe('own')
    expect(queueAccess(mine, 'user-b')).toBe('otherAccount')
    expect(queueAccess(mine, null)).toBe('locked')
    expect(queueAccess(queueOf(1), 'user-a')).toBe('own')
    expect(queueAccess(queueOf(1), null)).toBe('locked')
    expect(queueAccess(emptyQueue(), null)).toBe('own')
    expect(queueAccess(withOwner(emptyQueue(), 'user-a'), 'user-b')).toBe('own')
  })
})
