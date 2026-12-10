import { z } from 'zod'

/**
 * What changed, never the data itself: subscribers refetch through the normal,
 * authorized endpoints. `issue` means the issue's fields (and so its activity);
 * `timeline` means only its comments. This is what browsers receive.
 */
export interface IssueChange {
  scope: 'issue' | 'timeline'
  teamKey: string
  identifier: string
}

/** A change on the server's bus. `origin` is the tab that made it; it never leaves the server. */
export interface IssueEvent extends IssueChange {
  origin: string | null
}

/** What one connection receives: nothing for the tab's own change, and never another tab's id. */
export function eventForClient({ origin, ...change }: IssueEvent, clientId: string | null): IssueChange | null {
  return origin !== null && origin === clientId ? null : change
}

const issueChangeSchema = z.object({
  scope: z.enum(['issue', 'timeline']),
  teamKey: z.string().min(1).max(10),
  identifier: z.string().min(3).max(24)
})

/** Parses one server-sent message; anything malformed is null. */
export function parseIssueEvent(raw: string): IssueChange | null {
  try {
    const parsed = issueChangeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
