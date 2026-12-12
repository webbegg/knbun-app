import { nameKey } from '#layers/core/shared/names'
import type { Label } from '#layers/workspace/shared/types'

/** Creates a label in the workspace `slug` and resolves once issue views can show it. */
export type LabelCreator = (slug: string, name: string) => Promise<Label>

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
let creator: LabelCreator | undefined

/**
 * Lets the label pickers create labels. The labels layer registers it from a plugin, so
 * the issues layer doesn't depend on label management; without it, pickers only pick.
 */
export function registerLabelCreator(create: LabelCreator) {
  creator = create
}

export function labelCreator(): LabelCreator | undefined {
  return creator
}

/**
 * The name a picker should offer to create for `query`: the trimmed query, unless it's
 * empty or a label already has that name by the server's rule (any case, any spelling).
 */
export function labelToCreate(query: string, labels: readonly Label[]): string | undefined {
  const name = query.trim()
  if (!name) {
    return undefined
  }
  const key = nameKey(name)
  return labels.some(label => nameKey(label.name) === key) ? undefined : name
}
