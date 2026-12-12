import { z } from 'zod'
import type { WorkspaceChange } from '#layers/core/shared/realtime'

/**
 * What changed, never the data itself: subscribers refetch through the normal,
 * authorized endpoints. `issue` means the issue's fields (and so its activity);
 * `timeline` means only its comments.
 */
export interface IssueChange {
  scope: 'issue' | 'timeline'
  teamKey: string
  identifier: string
}

/** What browsers receive on a workspace's live-update stream. */
export type LiveChange = IssueChange | WorkspaceChange

/** A change on the server's bus. `origin` is the tab that made it; it never leaves the server. */
export type LiveEvent = LiveChange & { origin: string | null }

/** An issue change on the server's bus. */
export type IssueEvent = IssueChange & { origin: string | null }

/** What one connection receives: nothing for the tab's own change, and never another tab's id. */
export function eventForClient({ origin, ...change }: LiveEvent, clientId: string | null): LiveChange | null {
  return origin !== null && origin === clientId ? null : change as LiveChange
}

const liveChangeSchema = z.discriminatedUnion('scope', [
  z.object({
    scope: z.enum(['issue', 'timeline']),
    teamKey: z.string().min(1).max(10),
    identifier: z.string().min(3).max(24)
  }),
  z.object({ scope: z.literal('workspace'), issues: z.boolean() })
])

/** Parses one server-sent message; anything malformed is null. */
export function parseLiveChange(raw: string): LiveChange | null {
  try {
    const parsed = liveChangeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
