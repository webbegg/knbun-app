import type { MaybeRefOrGetter } from 'vue'
import {
  addNote, editNote, emptyQueue, loadQueue, next, removeNote, saveQueue, sendResult, waitingLabel
} from '#layers/ideas/app/utils/capture-queue'
import type { NoteDraft, QueuedNote, QueueState, SendResult } from '#layers/ideas/app/utils/capture-queue'

// The capture queue in the browser (M4 S7, D15): `captureQueue`'s pure steps over `localStorage`
// (`knbun:idea-queue:<slug>`), sent through `IdeasApi`. One store per workspace, shared by the
// capture box, the phone page and the `online` listener.

interface QueueStore {
  view: { state: QueueState, draining: boolean, /** Storage refused the last write: the note lives only in this tab. */ unsaved: boolean }
  save: (draft: NoteDraft, editing?: string) => Promise<{ ok: true, sent: boolean } | { ok: false, message: string }>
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
  const storage = storageOf()
  const view = reactive({ state: storage ? loadQueue(storage, slug) : emptyQueue(), draining: false, unsaved: false })

  /** Another tab may have changed the queue: read it again, change it, write it back. */
  function update(change: (state: QueueState) => QueueState) {
    const fresh = storage ? loadQueue(storage, slug) : view.state
    const changed = change(fresh)
    view.state = changed
    view.unsaved = storage ? !saveQueue(storage, slug, changed) : true
  }

  const send = async (item: QueuedNote): Promise<SendResult> => {
    try {
      await api.ideas.capture({ params: { slug }, payload: { note: item.note, references: item.references, clientKey: item.clientKey } })
      return { kind: 'status', status: 200 }
    } catch (cause) {
      return resultOfFailure(cause)
    }
  }

  async function drain() {
    if (view.draining) return
    view.draining = true
    try {
      update(state => state)
      for (let item = next(view.state); item !== null; item = next(view.state)) {
        const result = await send(item)
        const key = item.clientKey
        update(state => sendResult(state, key, result))
        // A note that stayed waiting says nothing about the notes after it: stop, keep the order, try it again next time.
        if (view.state.items.some(i => i.clientKey === key && i.status === 'waiting')) break
      }
    } finally {
      view.draining = false
    }
  }

  return {
    view,
    async save(draft, editing) {
      const key = editing ?? crypto.randomUUID()
      if (editing === undefined) {
        const added = addNote(storage ? loadQueue(storage, slug) : view.state, draft, key)
        if (!added.ok) return { ok: false, message: added.message }
        update(() => added.state)
      } else {
        if (draft.note.trim() === '') return { ok: false, message: 'Write a note' }
        update(state => editNote(state, key, draft))
      }
      await drain()
      return { ok: true, sent: !view.state.items.some(i => i.clientKey === key) }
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
  const store = computed(() => ideaQueue(toValue(slug)))
  const items = computed(() => store.value.view.state.items)
  return {
    items,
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
