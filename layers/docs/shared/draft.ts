/** The server's text and the version it is at. */
export interface ServerText {
  body: string
  version: number
}

/**
 * What the editor holds: the text, and the server state it started from. A save sends
 * `base.version`, so a change someone else made in between is refused (409), never
 * silently overwritten.
 */
export interface Draft {
  text: string
  base: ServerText
}

/**
 * The draft after the server's document changed (a refetch, a live update). While the text
 * is unchanged it follows the server; once edited it stays on its old version, unless the
 * server already says the same.
 */
export function syncDraft(draft: Draft, server: ServerText): Draft {
  if (draft.text === draft.base.body || draft.text === server.body) {
    return { text: server.body, base: server }
  }
  return draft
}

/** The draft after a save of `sent` came back at `version`; text typed meanwhile is kept. */
export function savedDraft(draft: Draft, sent: string, version: number): Draft {
  return { text: draft.text, base: { body: sent, version } }
}
