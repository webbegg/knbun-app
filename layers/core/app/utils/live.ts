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
  return {
    register<S extends OtherChange['scope']>(scope: S, handler: LiveHandler<Extract<OtherChange, { scope: S }>>) {
      handlers.set(scope, handler as LiveHandler)
    },
    /**
     * Hands a change of another layer's scope to its handler (an unregistered one is
     * dropped). True when the issue stream should not look at it.
     */
    dispatch(change: LiveChange, slug: string): change is OtherChange {
      if (ISSUE_STREAM_SCOPES.has(change.scope)) {
        return false
      }
      handlers.get(change.scope as OtherChange['scope'])?.onChange(change as OtherChange, slug)
      return true
    },
    resync(slug: string) {
      for (const handler of handlers.values()) {
        handler.onResync?.(slug)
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
