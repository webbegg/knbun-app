import type { IdeaDetail, IdeaSummary } from '#layers/ideas/shared/domain'

/**
 * Whether the loaded detail has a session running or a reply running: both change (state, cost)
 * without an ideas change (backlog C2). Bounded by the run: a session waiting for an answer is not
 * running, and the answer is announced.
 */
const live = (detail: IdeaDetail) => detail.replyingProposalId !== null
  || detail.evaluation?.state === 'pending' || detail.evaluation?.state === 'active'

/**
 * What a board fetch must load again. `all`: every active idea's detail (first load, this tab's
 * own actions, a resync, a workspace change). A set: only live changes came in since the stored
 * board was fetched, so only those ideas changed.
 */
export type BoardHint = 'all' | ReadonlySet<string>

/**
 * Which active ideas' details to fetch, and which to keep as loaded (follow-up R4-002: a live
 * change used to re-fetch every evaluating or proposed idea, in every tab). Beyond the hinted
 * ones, an idea is fetched again when the board never loaded it or its summary moved on, and while
 * it is evaluating, its session runs or a reply runs: those change without an ideas change.
 */
export function boardFetchPlan(active: readonly IdeaSummary[], previous: readonly IdeaDetail[] | undefined, hint: BoardHint): { fetch: string[], keep: Map<string, IdeaDetail> } {
  const loaded = new Map((previous ?? []).map(detail => [detail.id, detail]))
  const fetch: string[] = []
  const keep = new Map<string, IdeaDetail>()
  for (const idea of active) {
    const before = loaded.get(idea.id)
    if (hint === 'all' || hint.has(idea.id) || idea.state === 'evaluating' || before === undefined || before.updatedAt !== idea.updatedAt || live(before)) fetch.push(idea.id)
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
 * Per workspace, what changed and when, on one counter. A fetch passes the counter its stored
 * board was fetched at (`seen`, kept in the board itself) and loads what changed after it. Only a
 * stored board counts, so a fetch that fails, or whose result the cache drops, loses nothing.
 */
export function createBoardHints() {
  let counter = 0
  const allAt = new Map<string, number>()
  const changedAt = new Map<string, Map<string, number>>()
  return {
    /** Live changes for these ideas. */
    changed(slug: string, ids: readonly string[]) {
      counter++
      const ideas = changedAt.get(slug) ?? new Map<string, number>()
      for (const id of ids) ideas.set(id, counter)
      changedAt.set(slug, ideas)
    },
    /** Anything else: the next fetch loads every detail. */
    all(slug: string) {
      allAt.set(slug, ++counter)
    },
    /** A fetch starts over the board stored at `stored` (none: `undefined`): what it must load, and the counter it saw. */
    begin(slug: string, stored: number | undefined): { hint: BoardHint, seen: number } {
      const seen = counter
      const ideas = changedAt.get(slug) ?? new Map<string, number>()
      if (stored === undefined || (allAt.get(slug) ?? 0) > stored) return { hint: 'all', seen }
      const hint = new Set<string>()
      // Never pruned: one number per idea that changed this session, and a stored board may be older.
      for (const [id, at] of ideas) if (at > stored) hint.add(id)
      return { hint, seen }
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
