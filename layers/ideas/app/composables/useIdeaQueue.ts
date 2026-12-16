import type { MaybeRefOrGetter } from 'vue'
import {
  FOREIGN_MESSAGE, LOGIN_MESSAGE, SEND_TIMEOUT_MS,
  addNote, editNote, emptyQueue, isForeign, loadQueue, mergeQueues, next, ownedByOther, queueAccess, queueKey, removeNote, saveQueue, sendResult, waitingLabel, withOwner
} from '#layers/ideas/app/utils/capture-queue'
import type { NoteDraft, QueuedNote, QueueState, SendResult } from '#layers/ideas/app/utils/capture-queue'

// The capture queue in the browser (M4 S7, D15): `captureQueue`'s pure steps over `localStorage`
// (`knbun:idea-queue:<slug>`), sent through `IdeasApi`. One store per workspace, shared by the
// capture box, the phone page and the `online` listener.
//
// When storage refuses a write (quota, private mode), the in-memory state is the truth: it is never
// reloaded over until a write succeeds again, and that write merges with what other tabs stored
// meanwhile. Notes are private to the user who queued them (`owner`): another session on the same
// browser never sends them. A queue with no owner (the pre-release format) is adopted by the user
// who loads it.

const IN_FLIGHT_MESSAGE = 'This note is being sent right now. Save it again in a moment.'
const DELETE_IN_FLIGHT_MESSAGE = 'This note is being sent right now. If it arrives, delete the idea from the Ideas page; if not, delete it here in a moment.'
const DELETED_UNANSWERED_MESSAGE = 'Deleted here. An earlier send never answered and may still arrive: if it does, delete the idea from the Ideas page.'
/**
 * How long a request that never answers still counts as out. After that its note can be edited and
 * sent again; it keeps its key, so knbun never stores it twice.
 */
const IN_FLIGHT_MAX_MS = 3 * SEND_TIMEOUT_MS

interface QueueStore {
  view: { state: QueueState, draining: boolean, /** Storage refused the last write: the note lives only in this tab. */ unsaved: boolean }
  /** `sent`: the note has gone out. `unsaved`: storage refused the queue, so what still waits lives only in this tab. */
  save: (draft: NoteDraft, editing?: string) => Promise<{ ok: true, sent: boolean, unsaved: boolean } | { ok: false, message: string }>
  /**
   * Refused while the note's request is out: knbun may already be storing it as an idea (backlog
   * C4). A note whose request was given up on unanswered is deleted, with a `message` saying it may still arrive.
   */
  remove: (clientKey: string) => { ok: true, message: string | null } | { ok: false, message: string }
  /** Delete every note: the way out when another account's notes block capture. */
  clear: () => void
  drain: () => Promise<void>
}

const stores = new Map<string, QueueStore>()

const storageOf = (): Storage | undefined => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** How a failed capture reads to the queue: no answer is the network; an HTTP status carries the API's message. */
function resultOfFailure(cause: unknown): SendResult {
  const failure = cause as { statusCode?: unknown, statusMessage?: string, data?: { data?: { issues?: { message?: string }[] } } }
  if (typeof failure?.statusCode !== 'number') return { kind: 'network' }
  return { kind: 'status', status: failure.statusCode, message: failure.data?.data?.issues?.[0]?.message ?? failure.statusMessage }
}

function createStore(slug: string): QueueStore {
  const api = useApiClient()
  const session = useUserSession()
  const storage = storageOf()
  const view = reactive({ state: storage ? loadQueue(storage, slug) : emptyQueue(), draining: false, unsaved: false })
  const userId = () => session.user.value?.id ?? null
  /**
   * The notes with a request still out, counted per key: editing one would race with its removal.
   * A request leaves when it settles, even after the drain gave up on it at the timeout, or at the
   * latest after `IN_FLIGHT_MAX_MS`: one that never settles must not lock its note for good.
   */
  const inFlight = new Map<string, number>()
  /** Keys whose request was released at `IN_FLIGHT_MAX_MS` and has not answered: it may still land. */
  const unanswered = new Map<string, number>()
  /** One fewer released request for `key` is still out. */
  const answered = (key: string) => {
    const count = (unanswered.get(key) ?? 1) - 1
    if (count > 0) unanswered.set(key, count)
    else unanswered.delete(key)
  }
  let running: Promise<void> | null = null
  /** Keys sent or deleted while storage refused writes: storage may still hold them, and the merge must not bring them back. */
  const removed = new Set<string>()

  /** Write `changed` as the queue. The first write after storage refused some merges with what other tabs stored meanwhile. */
  function commit(changed: QueueState) {
    const gone = view.state.items.filter(item => !changed.items.some(i => i.clientKey === item.clientKey)).map(item => item.clientKey)
    if (view.unsaved) for (const key of gone) removed.add(key)
    if (!storage) {
      view.state = changed
      view.unsaved = true
      return
    }
    const toWrite = view.unsaved ? mergeQueues(changed, loadQueue(storage, slug), removed) : changed
    // Storage holds another account's notes: never write over them, keep this tab's in memory.
    if (toWrite === null) {
      view.state = changed
      view.unsaved = true
      return
    }
    if (saveQueue(storage, slug, toWrite)) {
      view.state = toWrite
      view.unsaved = false
      removed.clear()
    } else {
      for (const key of gone) removed.add(key)
      view.state = changed
      view.unsaved = true
    }
  }

  /** Another tab may have changed the queue: read it again, unless this tab holds notes storage never accepted. A queue with no owner goes to the signed-in user. */
  function refresh() {
    if (storage && !view.unsaved) view.state = loadQueue(storage, slug)
    const user = userId()
    if (user !== null && view.state.items.length > 0 && view.state.owner === undefined) commit(withOwner(view.state, user))
  }

  /** Change the queue and write it back. The change starts from storage's copy, or from memory while storage refuses writes. */
  function update(change: (state: QueueState) => QueueState) {
    refresh()
    const changed = change(view.state)
    if (changed === view.state) return
    commit(changed)
  }

  // A second tab's write to this queue.
  if (storage && typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('storage', (event) => {
      const { key } = event as StorageEvent
      if (key === null || key === queueKey(slug)) refresh()
    })
  }

  /** One send. It counts as a network failure if it has not answered in `SEND_TIMEOUT_MS`, so a hung request never holds the queue. */
  const send = async (item: QueuedNote): Promise<SendResult> => {
    const key = item.clientKey
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1)
    let left = false
    const leave = () => {
      if (left) return
      left = true
      const count = (inFlight.get(key) ?? 1) - 1
      if (count > 0) inFlight.set(key, count)
      else inFlight.delete(key)
    }
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let release: ReturnType<typeof setTimeout> | undefined
    let released = false
    const timeout = new Promise<SendResult>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true
        release = setTimeout(() => {
          released = true
          unanswered.set(key, (unanswered.get(key) ?? 0) + 1)
          leave()
        }, IN_FLIGHT_MAX_MS - SEND_TIMEOUT_MS)
        resolve({ kind: 'network' })
      }, SEND_TIMEOUT_MS)
    })
    const request = (async (): Promise<SendResult> => {
      try {
        await api.ideas.capture({ params: { slug }, payload: { note: item.note, references: item.references, clientKey: key } })
        return { kind: 'status', status: 200 }
      } catch (cause) {
        return resultOfFailure(cause)
      }
    })().then((result) => {
      clearTimeout(release)
      leave()
      // Only the released request's own answer settles what it may still do to the note.
      if (released) answered(key)
      // The drain gave up on this request at the timeout, but it still landed: fold in its answer (a success removes the note).
      if (timedOut) update(state => sendResult(state, key, result))
      return result
    })
    try {
      return await Promise.race([request, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  async function run() {
    view.draining = true
    try {
      refresh()
      // Each note is tried once per pass, so a queue that cannot change can never loop.
      const tried = new Set<string>()
      for (let item = next(view.state); item !== null && !tried.has(item.clientKey); item = next(view.state)) {
        // Another account's notes are private: send nothing, keep them.
        if (isForeign(view.state, userId())) break
        // A note whose earlier request is still out (abandoned at the timeout) is sent again with the
        // same key: knbun stores it once, and a dead request never holds the queue.
        const key = item.clientKey
        tried.add(key)
        const result = await send(item)
        update(state => sendResult(state, key, result))
        // A note that stayed waiting says nothing about the notes after it: stop, keep the order, try it again next time.
        if (view.state.items.some(i => i.clientKey === key && i.status === 'waiting')) break
      }
    } finally {
      view.draining = false
    }
  }

  /**
   * Run the drain, or join the one already running: the notes saved meanwhile go out in it. A drain
   * whose loop has ended can pick up nothing more, so it is not joined: a fresh one starts.
   */
  function drain(): Promise<void> {
    if (running && view.draining) return running
    const job: Promise<void> = run().finally(() => {
      if (running === job) running = null
    })
    running = job
    return job
  }

  return {
    view,
    async save(draft, editing) {
      const user = userId()
      if (user === null) return { ok: false, message: LOGIN_MESSAGE }
      refresh()
      if (isForeign(view.state, user)) return { ok: false, message: FOREIGN_MESSAGE }
      if (editing !== undefined && draft.note.trim() === '') return { ok: false, message: 'Write a note' }
      const waiting = editing !== undefined && view.state.items.some(i => i.clientKey === editing)
      if (waiting && inFlight.has(editing)) return { ok: false, message: IN_FLIGHT_MESSAGE }
      // A note edited after it went out (or was deleted elsewhere) is queued again as a new note: the text is never dropped.
      // So is one whose request was released unanswered: a late success for its key would otherwise drop the edit.
      const replacing = waiting && unanswered.has(editing) ? editing : undefined
      const key = waiting && replacing === undefined ? editing : crypto.randomUUID()
      let refusal = ''
      update((state) => {
        if (waiting && replacing === undefined) return editNote(state, key, draft)
        const added = addNote(replacing === undefined ? state : removeNote(state, replacing), draft, key)
        if (!added.ok) {
          refusal = added.message
          return state
        }
        return withOwner(added.state, user)
      })
      if (refusal !== '') return { ok: false, message: refusal }
      await drain()
      return { ok: true, sent: !view.state.items.some(i => i.clientKey === key), unsaved: view.unsaved }
    },
    /** Delete one note: the person's own, or another signed-in account's unread. Never while signed out. */
    remove(clientKey) {
      if (inFlight.has(clientKey)) return { ok: false, message: DELETE_IN_FLIGHT_MESSAGE }
      update(state => queueAccess(state, userId()) === 'locked' ? state : removeNote(state, clientKey))
      return { ok: true, message: unanswered.has(clientKey) ? DELETED_UNANSWERED_MESSAGE : null }
    },
    /** Delete another signed-in account's notes, unread. Never the person's own (signed out included). */
    clear() {
      refresh()
      if (!ownedByOther(view.state, userId())) return
      update(state => ownedByOther(state, userId()) ? emptyQueue() : state)
    },
    drain
  }
}

/** The workspace's store, made on first use. Not a composable: the `online` listener calls it too. */
export function ideaQueue(slug: string): QueueStore {
  let store = stores.get(slug)
  if (!store) {
    store = createStore(slug)
    stores.set(slug, store)
  }
  return store
}

/**
 * A workspace was opened, or the browser came back online: drain the workspace's queue. The store reads the signed-in user,
 * which needs the app's context, and an event handler has none, so it runs inside `runWithContext`.
 */
export function drainOnline(app: { runWithContext: <T>(run: () => T) => T | Promise<Awaited<T>> }, slug: unknown) {
  if (typeof slug === 'string' && slug) void app.runWithContext(() => ideaQueue(slug).drain())
}

/** The capture queue of the workspace `slug`, reactive. */
export function useIdeaQueue(slug: MaybeRefOrGetter<string>) {
  const { user } = useUserSession()
  const store = computed(() => ideaQueue(toValue(slug)))
  const items = computed(() => store.value.view.state.items)
  return {
    items,
    /** `own`, `otherAccount` (unread, deletable) or `locked` (signed out: hidden and kept). */
    access: computed(() => queueAccess(store.value.view.state, user.value?.id ?? null)),
    /** "N notes waiting to send" while any wait. */
    label: computed(() => waitingLabel(store.value.view.state)),
    /** Why the oldest waiting note has not gone out (the network, a busy server, a login). */
    problem: computed(() => items.value.find(item => item.status === 'waiting' && item.message)?.message ?? null),
    draining: computed(() => store.value.view.draining),
    unsaved: computed(() => store.value.view.unsaved),
    save: (draft: NoteDraft, editing?: string) => store.value.save(draft, editing),
    remove: (clientKey: string) => store.value.remove(clientKey),
    clear: () => store.value.clear(),
    /** "Send now", and the send on page open and on `online`. */
    send: () => store.value.drain()
  }
}
