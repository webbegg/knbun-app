type KeyFor = (slug: string) => readonly string[]

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
const keys = new Map<string, KeyFor>()

/**
 * Declares a query that holds data the whole workspace shares (e.g. labels), so it is
 * refetched when someone else changes that data. Call from a plugin.
 */
export function registerWorkspaceData(id: string, keyFor: KeyFor) {
  keys.set(id, keyFor)
}

/** The query keys of every registered kind of workspace-wide data, for the workspace `slug`. */
export function workspaceDataKeys(slug: string): Array<readonly string[]> {
  return [...keys.values()].map(keyFor => keyFor(slug))
}
