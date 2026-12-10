import { z } from 'zod'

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

/** A change as sent to browsers. `origin` is the tab that made it, so that tab can skip it. */
export interface IssueEvent extends IssueChange {
  origin: string | null
}

const issueEventSchema = z.object({
  scope: z.enum(['issue', 'timeline']),
  teamKey: z.string().min(1).max(10),
  identifier: z.string().min(3).max(24),
  origin: z.string().max(64).nullable()
})

/** Parses one server-sent message; anything malformed is null. */
export function parseIssueEvent(raw: string): IssueEvent | null {
  try {
    const parsed = issueEventSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
