// The offline capture queue (M4 S7, D15): notes wait on this device until knbun accepts them.
// The logic is pure: it takes a state and returns the next one. Storage sits behind `QueueStorage`
// (a `localStorage`-shaped adapter), so nothing here touches the browser.

/** At most 20 notes wait on a device. */
export const QUEUE_MAX = 20
/**
 * The most notes read back from storage. A merge of two tabs' queues may go over `QUEUE_MAX` (it
 * never drops a note), so loading allows room for that and only cuts damaged or tampered data.
 */
const STORED_MAX = 2 * QUEUE_MAX

export const NETWORK_MESSAGE = 'Not sent: knbun is unreachable. Your note is saved on this device.'
export const BUSY_MESSAGE = 'Not sent yet: knbun is busy. Your note is saved on this device.'
export const LOGIN_MESSAGE = 'Log in again to send your saved notes.'
export const QUEUE_FULL_MESSAGE = `This device already holds ${QUEUE_MAX} unsent notes. Send or delete some first.`
export const REFUSED_MESSAGE = 'knbun did not accept this note.'
export const FOREIGN_MESSAGE = 'Saved notes from another account are waiting on this device. Delete them to capture here.'
/** A send that has not answered by then counts as a network failure, so one hung request never blocks the queue. */
export const SEND_TIMEOUT_MS = 20_000
const EMPTY_NOTE_MESSAGE = 'Write a note'

export interface QueueReference { url: string, title?: string }

/** What a person writes: the note and its links. */
export interface NoteDraft { note: string, references: readonly QueueReference[] }

export interface QueuedNote {
  /** A uuid made when the note was added; every resend carries it, so the server never stores a note twice. */
  clientKey: string
  note: string
  references: QueueReference[]
  /** `waiting`: sent on the next attempt. `refused`: knbun rejected it; it stays until edited or deleted. */
  status: 'waiting' | 'refused'
  /** The last failure or refusal, in plain words; absent before the first attempt. */
  message?: string
}

/**
 * The serialisable state stored under `knbun:idea-queue:<slug>`, oldest note first. `owner` is the
 * id of the user who queued the notes: they are private, so only that user's session sends them.
 */
export interface QueueState { items: QueuedNote[], owner?: string }

export const emptyQueue = (): QueueState => ({ items: [] })

/** How a send ended, as the sender sees it: no answer at all, or an HTTP status (with the API's error message). */
export type SendResult = { kind: 'network' } | { kind: 'status', status: number, message?: string }

export type AddResult
  = | { ok: true, state: QueueState }
    | { ok: false, reason: 'full' | 'empty', message: string }

const replace = (state: QueueState, clientKey: string, change: (item: QueuedNote) => QueuedNote): QueueState =>
  state.items.some(item => item.clientKey === clientKey)
    ? { ...state, items: state.items.map(item => item.clientKey === clientKey ? change(item) : item) }
    : state

const cleanReferences = (references: readonly QueueReference[]): QueueReference[] => references
  .map(({ url, title }) => ({ url: url.trim(), ...title?.trim() ? { title: title.trim() } : {} }))
  .filter(reference => reference.url !== '')

/** Queue a note at the end. A `clientKey` already queued is a no-op (one note, one key); a full queue refuses. */
export function addNote(state: QueueState, draft: NoteDraft, clientKey: string): AddResult {
  if (state.items.some(item => item.clientKey === clientKey)) return { ok: true, state }
  const note = draft.note.trim()
  if (note === '') return { ok: false, reason: 'empty', message: EMPTY_NOTE_MESSAGE }
  if (state.items.length >= QUEUE_MAX) return { ok: false, reason: 'full', message: QUEUE_FULL_MESSAGE }
  return { ok: true, state: { ...state, items: [...state.items, { clientKey, note, references: cleanReferences(draft.references), status: 'waiting' }] } }
}

/** Stamp the queue with the user it belongs to. */
export const withOwner = (state: QueueState, owner: string): QueueState => ({ ...state, owner })

/**
 * Notes that are not the current user's: they wait on this device but are never sent, shown or
 * edited by this session. An empty queue belongs to nobody; a signed-out session counts as foreign,
 * so the notes stay private. A queue with no owner (the pre-owner format) is foreign here too: the
 * store adopts it for the signed-in user before asking, by stamping `withOwner`.
 */
export const isForeign = (state: QueueState, userId: string | null): boolean =>
  state.items.length > 0 && (userId === null || state.owner !== userId)

/**
 * The notes belong to another signed-in account: only then may this session delete them unread.
 * Signed out, or with no owner yet, they may be the person's own (a 401 signs them out), so they
 * are never offered for deletion as someone else's.
 */
export const ownedByOther = (state: QueueState, userId: string | null): boolean =>
  userId !== null && state.items.length > 0 && state.owner !== undefined && state.owner !== userId

/**
 * How this session may see the notes. `own`: read, edit, send and delete them. `otherAccount`:
 * another signed-in account's notes, counted and deletable unread. `locked`: signed out; they may be
 * the person's own, so they are hidden and kept, never deleted. A queue with no owner is the
 * signed-in user's: the store adopts it for them on its next read.
 */
export type QueueAccess = 'own' | 'otherAccount' | 'locked'

export const queueAccess = (state: QueueState, userId: string | null): QueueAccess =>
  state.items.length === 0 || (userId !== null && (state.owner === undefined || state.owner === userId))
    ? 'own'
    : userId === null ? 'locked' : 'otherAccount'

/**
 * This tab's queue joined with what storage now holds, for the first write after storage refused
 * some: storage's order first, then the notes only this tab has. This tab's copy wins for a key both
 * hold. `removed` are the keys this tab sent or deleted meanwhile: storage still has them, and they
 * must not come back. A queue holds one owner's notes: when storage holds another account's notes,
 * this tab's (if it has none) leave them as they are, and otherwise there is no merge (`null`): the
 * caller keeps its notes in memory and never writes over the other account's. The result may go
 * over `QUEUE_MAX`: a merge never drops a note, and `addNote` refuses new ones until the queue is
 * back under the cap.
 */
export function mergeQueues(memory: QueueState, stored: QueueState, removed: ReadonlySet<string>): QueueState | null {
  const owner = memory.owner ?? stored.owner
  const sameOwner = memory.owner === undefined || stored.owner === undefined || memory.owner === stored.owner
  if (!sameOwner && stored.items.length > 0) return memory.items.length === 0 ? stored : null
  if (!sameOwner) return memory
  const mine = new Map(memory.items.map(item => [item.clientKey, item]))
  const kept = stored.items.filter(item => !removed.has(item.clientKey)).map(item => mine.get(item.clientKey) ?? item)
  const known = new Set(kept.map(item => item.clientKey))
  const added = memory.items.filter(item => !known.has(item.clientKey))
  return { ...owner !== undefined && { owner }, items: [...kept, ...added] }
}

/**
 * The note to send now: the oldest one that is not refused. A refused note does not block the ones
 * after it, because a refusal (400) is about that note alone and would otherwise hold every later
 * note hostage. A failed send (network, 429, 5xx, 401) is different: it says nothing about the note,
 * so the caller stops its pass there and keeps the order, retrying that same note next time.
 */
export function next(state: QueueState): QueuedNote | null {
  return state.items.find(item => item.status === 'waiting') ?? null
}

/** The note was accepted (a 200 for a key knbun already holds counts): drop it. Repeating this changes nothing. */
export function sent(state: QueueState, clientKey: string): QueueState {
  return state.items.some(item => item.clientKey === clientKey)
    ? { ...state, items: state.items.filter(item => item.clientKey !== clientKey) }
    : state
}

const failureMessage = (failure: SendResult): string => {
  if (failure.kind === 'network') return NETWORK_MESSAGE
  return failure.status === 401 ? LOGIN_MESSAGE : BUSY_MESSAGE
}

/** A send that failed without judging the note (network, 429, 5xx, 401): keep it, key and all, with the reason. */
export function failed(state: QueueState, clientKey: string, failure: SendResult): QueueState {
  const message = failureMessage(failure)
  return replace(state, clientKey, ({ clientKey, note, references }) => ({ clientKey, note, references, status: 'waiting', message }))
}

/** knbun refused the note (400): keep it with the error until it is edited or deleted. */
export function refused(state: QueueState, clientKey: string, message: string): QueueState {
  return replace(state, clientKey, ({ clientKey, note, references }) => ({ clientKey, note, references, status: 'refused', message }))
}

/** Fold one send's result into the queue. 2xx is sent; 401, 429, 5xx and no answer keep the note; any other status refuses it. */
export function sendResult(state: QueueState, clientKey: string, result: SendResult): QueueState {
  if (result.kind === 'network') return failed(state, clientKey, result)
  const { status } = result
  if (status >= 200 && status < 300) return sent(state, clientKey)
  if (status === 401 || status === 429 || status >= 500) return failed(state, clientKey, result)
  return refused(state, clientKey, result.message || REFUSED_MESSAGE)
}

/** Replace a note's text and links (after a refusal, say). It keeps its place and its `clientKey` and is sent again. An empty note changes nothing. */
export function editNote(state: QueueState, clientKey: string, draft: NoteDraft): QueueState {
  const note = draft.note.trim()
  if (note === '') return state
  return replace(state, clientKey, item => ({ clientKey: item.clientKey, note, references: cleanReferences(draft.references), status: 'waiting' }))
}

export function removeNote(state: QueueState, clientKey: string): QueueState {
  return sent(state, clientKey)
}

/** How much room is left under the cap. */
export function cap(state: QueueState): { full: boolean, room: number } {
  const room = Math.max(0, QUEUE_MAX - state.items.length)
  return { full: room === 0, room }
}

/** Notes that will be sent on the next attempt; refused ones wait for the person, not for the network. */
export const waitingCount = (state: QueueState): number => state.items.filter(item => item.status === 'waiting').length

/** "N notes waiting to send" while any wait, else null. */
export function waitingLabel(state: QueueState): string | null {
  const count = waitingCount(state)
  return count === 0 ? null : `${count} ${count === 1 ? 'note' : 'notes'} waiting to send`
}

// --- Storage adapter -------------------------------------------------------------------------

/** The part of `localStorage` the queue uses. */
export interface QueueStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export const queueKey = (slug: string): string => `knbun:idea-queue:${slug}`

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function parseItem(value: unknown): QueuedNote | null {
  if (!isRecord(value) || typeof value.clientKey !== 'string' || value.clientKey === '' || typeof value.note !== 'string') return null
  const references = Array.isArray(value.references)
    ? value.references.flatMap((r): QueueReference[] => isRecord(r) && typeof r.url === 'string' ? [{ url: r.url, ...typeof r.title === 'string' ? { title: r.title } : {} }] : [])
    : []
  return {
    clientKey: value.clientKey,
    note: value.note,
    references,
    status: value.status === 'refused' ? 'refused' : 'waiting',
    ...typeof value.message === 'string' ? { message: value.message } : {}
  }
}

/** Read the queue; missing, unreadable or damaged data gives an empty queue, and malformed items or any past the cap are dropped. */
export function loadQueue(storage: QueueStorage, slug: string): QueueState {
  try {
    const raw = storage.getItem(queueKey(slug))
    if (raw === null) return emptyQueue()
    const parsed: unknown = JSON.parse(raw)
    const items = isRecord(parsed) && Array.isArray(parsed.items) ? parsed.items : []
    const seen = new Set<string>()
    const valid: QueuedNote[] = []
    for (const value of items) {
      const item = parseItem(value)
      if (!item || seen.has(item.clientKey)) continue
      seen.add(item.clientKey)
      valid.push(item)
    }
    const owner = isRecord(parsed) && typeof parsed.owner === 'string' && parsed.owner !== '' ? parsed.owner : undefined
    return { ...owner !== undefined && { owner }, items: valid.slice(0, STORED_MAX) }
  } catch {
    return emptyQueue()
  }
}

/** Write the queue (an empty one removes the entry). False when storage refused (full, private mode), so the caller can say the note is not saved. */
export function saveQueue(storage: QueueStorage, slug: string, state: QueueState): boolean {
  try {
    if (state.items.length === 0) storage.removeItem(queueKey(slug))
    else storage.setItem(queueKey(slug), JSON.stringify(state))
    return true
  } catch {
    return false
  }
}
