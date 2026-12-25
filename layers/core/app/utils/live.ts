import type { LiveChange } from '#layers/core/shared/realtime'

/** The scopes the issue live-update stream handles itself. */
const ISSUE_STREAM_SCOPES = new Set<LiveChange['scope']>(['workspace', 'issue', 'timeline'])

type OtherChange = Exclude<LiveChange, { scope: 'workspace' | 'issue' | 'timeline' }>

export interface LiveHandler<C extends OtherChange = OtherChange> {
  onChange: (change: C, slug: string) => void
  /** After the stream reconnected: changes may have been missed. */
  onResync?: (slug: string) => void
}

/** A registry of handlers for the scopes other layers own (e.g. `docs`), on the tab's one stream. */
export function createLiveHandlers() {
  const handlers = new Map<OtherChange['scope'], LiveHandler>()
  /** Extra listeners per scope, by id: called after the owning handler, never replacing it. */
  const listeners = new Map<OtherChange['scope'], Map<string, LiveHandler>>()
  return {
    register<S extends OtherChange['scope']>(scope: S, handler: LiveHandler<Extract<OtherChange, { scope: S }>>) {
      handlers.set(scope, handler as LiveHandler)
    },
    /** Adds (or, by the same id, replaces) a listener on a scope another layer owns. */
    listen<S extends OtherChange['scope']>(id: string, scope: S, listener: LiveHandler<Extract<OtherChange, { scope: S }>>) {
      const forScope = listeners.get(scope) ?? new Map<string, LiveHandler>()
      forScope.set(id, listener as LiveHandler)
      listeners.set(scope, forScope)
    },
    /**
     * Hands a change of another layer's scope to its handler (an unregistered one is
     * dropped). True when the issue stream should not look at it.
     */
    dispatch(change: LiveChange, slug: string): change is OtherChange {
      if (ISSUE_STREAM_SCOPES.has(change.scope)) {
        return false
      }
      const scope = change.scope as OtherChange['scope']
      handlers.get(scope)?.onChange(change as OtherChange, slug)
      for (const listener of listeners.get(scope)?.values() ?? []) {
        listener.onChange(change as OtherChange, slug)
      }
      return true
    },
    resync(slug: string) {
      for (const handler of handlers.values()) {
        handler.onResync?.(slug)
      }
      for (const forScope of listeners.values()) {
        for (const listener of forScope.values()) {
          listener.onResync?.(slug)
        }
      }
    }
  }
}

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
const live = createLiveHandlers()

/**
 * Lets a layer react to its own live changes over the tab's one event stream (opened by
 * `useIssueLiveUpdates`), never a second EventSource. Call from a plugin.
 */
export const registerLiveHandler = live.register
/**
 * Lets a layer hear another layer's scope (e.g. boards refreshing ref cards on `docs`) without
 * taking over its handler. Call from a plugin; the same id replaces its earlier listener.
 */
export const registerLiveListener = live.listen
/** For the stream: hands a change to its layer's handler; true when the issue code should skip it. */
export const dispatchLiveChange = live.dispatch
export const resyncLiveHandlers = live.resync

/** What another layer hears about an issue that changed (its fields, or data kept beside it). */
export interface IssueChangeListener {
  onChange: (change: { teamKey: string, identifier: string }, slug: string) => void
  /** After the stream reconnected: changes may have been missed. */
  onResync?: (slug: string) => void
}

const issueListeners = new Map<string, IssueChangeListener>()

/**
 * Lets a layer that keeps data beside issues (e.g. readiness) refresh it on the `issue` scope,
 * which the issue stream handles itself. Call from a plugin.
 */
export function registerIssueChangeListener(id: string, listener: IssueChangeListener) {
  issueListeners.set(id, listener)
}

/** For the issue stream: an `issue` change, or a resync (`change` null). */
export function notifyIssueChange(change: { teamKey: string, identifier: string } | null, slug: string) {
  for (const listener of issueListeners.values()) {
    if (change === null) listener.onResync?.(slug)
    else listener.onChange(change, slug)
  }
}
