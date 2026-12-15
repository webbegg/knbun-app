import type { IdeaDetail, IdeaSummary } from '#layers/ideas/shared/domain'

/**
 * What the next board fetch must load again. `all`: every active idea's detail (first load, this
 * tab's own actions, a resync, a workspace change). A set: only live changes came in since the
 * last fetch, so only those ideas changed.
 */
export type BoardHint = 'all' | ReadonlySet<string>

/**
 * Which active ideas' details to fetch, and which to keep as loaded (follow-up R4-002: a live
 * change used to re-fetch every evaluating or proposed idea, in every tab). Beyond the hinted
 * ones, an idea is fetched again when the board never loaded it or its summary moved on.
 */
export function boardFetchPlan(active: readonly IdeaSummary[], previous: readonly IdeaDetail[] | undefined, hint: BoardHint): { fetch: string[], keep: Map<string, IdeaDetail> } {
  const loaded = new Map((previous ?? []).map(detail => [detail.id, detail]))
  const fetch: string[] = []
  const keep = new Map<string, IdeaDetail>()
  for (const idea of active) {
    const before = loaded.get(idea.id)
    if (hint === 'all' || hint.has(idea.id) || before === undefined || before.updatedAt !== idea.updatedAt) fetch.push(idea.id)
    else keep.set(idea.id, before)
  }
  return { fetch, keep }
}

/** The board's details in the order of the active ideas: the fetched ones, else the kept ones. */
export function assembleDetails(active: readonly IdeaSummary[], keep: ReadonlyMap<string, IdeaDetail>, fetched: readonly IdeaDetail[]): IdeaDetail[] {
  const fresh = new Map(fetched.map(detail => [detail.id, detail]))
  return active.flatMap((idea) => {
    const detail = fresh.get(idea.id) ?? keep.get(idea.id)
    return detail ? [detail] : []
  })
}

/**
 * Per workspace, what the next board fetch must load again: everything until one fetch succeeds,
 * then what came in since. A fetch reads it when it starts and clears only what it loaded once it
 * succeeds, so a fetch that fails, or is overtaken by another, loses nothing.
 */
export function createBoardHints() {
  interface Pending { all: boolean, allSeq: number, ids: Set<string> }
  const pending = new Map<string, Pending>()
  const stateOf = (slug: string): Pending => {
    let state = pending.get(slug)
    if (!state) {
      state = { all: true, allSeq: 0, ids: new Set() }
      pending.set(slug, state)
    }
    return state
  }
  return {
    /** Live changes for these ideas. */
    changed(slug: string, ids: readonly string[]) {
      const state = stateOf(slug)
      for (const id of ids) state.ids.add(id)
    },
    /** Anything else: the next fetch loads every detail. */
    all(slug: string) {
      const state = stateOf(slug)
      state.all = true
      state.allSeq++
    },
    /** A fetch starts: what it must load, and `done` once it succeeded. */
    begin(slug: string): { hint: BoardHint, done: () => void } {
      const state = stateOf(slug)
      const ids = new Set(state.ids)
      const all = state.all
      const allSeq = state.allSeq
      return {
        hint: all ? 'all' : ids,
        done() {
          if (all && state.allSeq === allSeq) state.all = false
          for (const id of ids) state.ids.delete(id)
        }
      }
    }
  }
}

/** Collects live changes for `delayMs`, then hands each workspace's changed ids over once. */
export function batchChanges(delayMs: number, flush: (slug: string, ids: string[]) => void) {
  const pending = new Map<string, Set<string>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  return (slug: string, id: string) => {
    const ids = pending.get(slug) ?? new Set<string>()
    ids.add(id)
    pending.set(slug, ids)
    timer ??= setTimeout(() => {
      timer = undefined
      const batch = [...pending]
      pending.clear()
      for (const [s, changed] of batch) flush(s, [...changed])
    }, delayMs)
  }
}
