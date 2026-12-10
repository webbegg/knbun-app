// Pure list-focus and selection rules behind J/K/X. Kept free of Vue for unit tests.

/** The id `delta` rows away from `current`, clamped to the list. Unknown or no focus starts at the top. */
export function stepFocus(ids: readonly string[], current: string | null, delta: number): string | null {
  if (ids.length === 0) {
    return null
  }
  const index = current ? ids.indexOf(current) : -1
  if (index === -1) {
    return ids[0]!
  }
  return ids[Math.min(ids.length - 1, Math.max(0, index + delta))]!
}

export function toggleSelected(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected)
  if (!next.delete(id)) {
    next.add(id)
  }
  return next
}

/** What a property action applies to: the selection (in list order) if any, else the focused row. */
export function actionTargets(ids: readonly string[], selected: ReadonlySet<string>, focused: string | null): string[] {
  const chosen = ids.filter(id => selected.has(id))
  if (chosen.length > 0) {
    return chosen
  }
  return focused && ids.includes(focused) ? [focused] : []
}
