import type { MaybeRefOrGetter } from 'vue'
import {
  FOREIGN_MESSAGE, LOGIN_MESSAGE, SEND_TIMEOUT_MS,
  addNote, editNote, emptyQueue, isForeign, loadQueue, next, queueKey, removeNote, saveQueue, sendResult, waitingLabel, withOwner
} from '#layers/ideas/app/utils/capture-queue'
import type { NoteDraft, QueuedNote, QueueState, SendResult } from '#layers/ideas/app/utils/capture-queue'

// The capture queue in the browser (M4 S7, D15): `captureQueue`'s pure steps over `localStorage`
// (`knbun:idea-queue:<slug>`), sent through `IdeasApi`. One store per workspace, shared by the
// capture box, the phone page and the `online` listener.
//
// When storage refuses a write (quota, private mode), the in-memory state is the truth: it is never
// reloaded over until a write succeeds again. Notes are private to the user who queued them
// (`owner`): another session on the same browser never sends them.

const IN_FLIGHT_MESSAGE = 'This note is being sent right now. Save it again in a moment.'

interface QueueStore {
  view: { state: QueueState, draining: boolean, /** Storage refused the last write: the note lives only in this tab. */ unsaved: boolean }
  /** `sent`: the note has gone out. `unsaved`: storage refused the queue, so what still waits lives only in this tab. */
  save: (draft: NoteDraft, editing?: string) => Promise<{ ok: true, sent: boolean, unsaved: boolean } | { ok: false, message: string }>
  remove: (clientKey: string) => void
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
  /** The note being sent right now: editing it would race with its removal. */
  let inFlight: string | null = null
  let running: Promise<void> | null = null

  /** Another tab may have changed the queue: read it again, unless this tab holds notes storage never accepted. */
  function refresh() {
    if (storage && !view.unsaved) view.state = loadQueue(storage, slug)
  }

  /** Change the queue and write it back. The change starts from storage's copy, or from memory while storage refuses writes. */
  function update(change: (state: QueueState) => QueueState) {
    refresh()
    const changed = change(view.state)
    if (changed === view.state) return
    view.state = changed
    view.unsaved = storage ? !saveQueue(storage, slug, changed) : true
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
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<SendResult>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'network' }), SEND_TIMEOUT_MS)
    })
    const request = (async (): Promise<SendResult> => {
      try {
        await api.ideas.capture({ params: { slug }, payload: { note: item.note, references: item.references, clientKey: item.clientKey } })
        return { kind: 'status', status: 200 }
      } catch (cause) {
        return resultOfFailure(cause)
      }
    })()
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
        const key = item.clientKey
        tried.add(key)
        inFlight = key
        let result: SendResult
        try {
          result = await send(item)
        } finally {
          inFlight = null
        }
        update(state => sendResult(state, key, result))
        // A note that stayed waiting says nothing about the notes after it: stop, keep the order, try it again next time.
        if (view.state.items.some(i => i.clientKey === key && i.status === 'waiting')) break
      }
    } finally {
      view.draining = false
    }
  }

  /** Run the drain, or join the one already running: the notes saved meanwhile go out in it. */
  function drain(): Promise<void> {
    running ??= run().finally(() => {
      running = null
    })
    return running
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
      if (waiting && editing === inFlight) return { ok: false, message: IN_FLIGHT_MESSAGE }
      // A note edited after it went out (or was deleted elsewhere) is queued again as a new note: the text is never dropped.
      const key = waiting ? editing : crypto.randomUUID()
      let refusal = ''
      update((state) => {
        if (waiting) return editNote(state, key, draft)
        const added = addNote(state, draft, key)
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
    remove(clientKey) {
      update(state => removeNote(state, clientKey))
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

/** The capture queue of the workspace `slug`, reactive. */
export function useIdeaQueue(slug: MaybeRefOrGetter<string>) {
  const { user } = useUserSession()
  const store = computed(() => ideaQueue(toValue(slug)))
  const items = computed(() => store.value.view.state.items)
  return {
    items,
    /** The notes belong to another account: they wait here, unread and never sent, until deleted. */
    foreign: computed(() => isForeign(store.value.view.state, user.value?.id ?? null)),
    /** "N notes waiting to send" while any wait. */
    label: computed(() => waitingLabel(store.value.view.state)),
    /** Why the oldest waiting note has not gone out (the network, a busy server, a login). */
    problem: computed(() => items.value.find(item => item.status === 'waiting' && item.message)?.message ?? null),
    draining: computed(() => store.value.view.draining),
    unsaved: computed(() => store.value.view.unsaved),
    save: (draft: NoteDraft, editing?: string) => store.value.save(draft, editing),
    remove: (clientKey: string) => store.value.remove(clientKey),
    /** "Send now", and the send on page open and on `online`. */
    send: () => store.value.drain()
  }
}
