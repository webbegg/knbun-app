import { Context, Layer } from 'effect'

/** At most this many runs of knbun's own agent at once in the process (D8). */
export const PROCESS_RUNS_MAX = 3

/** Gives back a slot; a second call does nothing. */
export type Release = () => void

/**
 * In-process run counters (D8), taken and given back synchronously so two requests can
 * never both pass a check before either counts.
 */
export class AgentSlots extends Context.Service<AgentSlots, {
  /** A process slot only (the settings Test), or undefined when the process is full. */
  readonly takeProcess: () => Release | undefined
  /** A process slot and one of the workspace's `max`, or undefined when either is full. */
  readonly take: (workspaceId: string, max: number) => Release | undefined
}>()('knbun/agents/AgentSlots') {
  static layer(processMax = PROCESS_RUNS_MAX) {
    return Layer.sync(AgentSlots, () => AgentSlots.of(makeSlots(processMax)))
  }
}

export function makeSlots(processMax = PROCESS_RUNS_MAX) {
  let running = 0
  const perWorkspace = new Map<string, number>()
  const once = (release: () => void): Release => {
    let done = false
    return () => {
      if (done) return
      done = true
      release()
    }
  }
  return {
    takeProcess: () => {
      if (running >= processMax) return undefined
      running++
      return once(() => {
        running--
      })
    },
    take: (workspaceId: string, max: number) => {
      const inWorkspace = perWorkspace.get(workspaceId) ?? 0
      if (running >= processMax || inWorkspace >= max) return undefined
      running++
      perWorkspace.set(workspaceId, inWorkspace + 1)
      return once(() => {
        running--
        const left = (perWorkspace.get(workspaceId) ?? 1) - 1
        if (left > 0) perWorkspace.set(workspaceId, left)
        else perWorkspace.delete(workspaceId)
      })
    }
  }
}
