/**
 * Ideas (M4): a quick capture (a short note plus references) that knbun evaluates with a
 * server agent session and turns into proposals a person decides. Shared by the server and
 * the SPA. Plan: tasks/m4-ideas.md.
 */

export const IDEA_STATES = ['new', 'evaluating', 'proposed', 'resolved', 'archived'] as const
export type IdeaState = typeof IDEA_STATES[number]

export const REFERENCE_KINDS = ['video', 'podcast', 'article', 'repo', 'other'] as const
export type ReferenceKind = typeof REFERENCE_KINDS[number]

export const PROPOSAL_KINDS = ['enrich_project', 'create_issues', 'new_project', 'discard'] as const
export type ProposalKind = typeof PROPOSAL_KINDS[number]

export const PROPOSAL_STATES = ['pending', 'accepted', 'edited', 'rejected'] as const
export type ProposalState = typeof PROPOSAL_STATES[number]

/** Each of a proposal's four risk axes (milestone D19): a level with a reason, never a total. */
export const AXIS_LEVELS = ['low', 'medium', 'high'] as const
export type AxisLevel = typeof AXIS_LEVELS[number]
export const AXES = ['fit', 'evidence', 'effort', 'reversibility'] as const
export type Axis = typeof AXES[number]

/** Who wrote a message in a proposal's thread (S9). */
export const MESSAGE_AUTHOR_KINDS = ['person', 'agent'] as const
export type MessageAuthorKind = typeof MESSAGE_AUTHOR_KINDS[number]

export const NOTE_MAX = 4000
export const TITLE_MAX = 80
export const ANSWER_MAX = 300
export const REFERENCES_MAX = 10
export const REFERENCE_URL_MAX = 2000
export const REFERENCE_TITLE_MAX = 200
/** A reply or an agent's answer in a proposal's thread (S9). */
export const MESSAGE_MAX = 2000
/**
 * The most characters a put-aside draft's edits may hold (S9, R1-002), counted by `editsSize`:
 * above the largest valid payload (three enrich bodies of `ENRICH_BODY_MAX` = 50 000 each, with
 * their titles), so no real edit is refused.
 */
export const ASIDE_EDITS_MAX = 160_000
/**
 * The size of a draft's edits: the characters of every string, keys included, and 1 for each
 * other value. Not the JSON length, which escaping (newlines, quotes, control characters)
 * inflates by up to 6 times, so a valid body would be refused for what it contains.
 */
export function editsSize(value: unknown): number {
  let size = 0
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const item = pending.pop()
    if (typeof item === 'string') {
      size += item.length
    } else if (Array.isArray(item)) {
      size += 1
      // One by one: spreading a huge array into `push` overflows the call stack (a 500, not a 400).
      for (const child of item) pending.push(child)
    } else if (typeof item === 'object' && item !== null) {
      size += 1
      for (const [key, child] of Object.entries(item)) {
        size += key.length
        pending.push(child)
      }
    } else {
      size += 1
    }
  }
  return size
}
/** The line a person keeps as guidance (S10). */
export const KEEP_TEXT_MAX = 500
/** What the agent's thread message says when a reply run changed nothing (S9). */
export const NO_CHANGE_MADE = 'No change made'
/** The agent's thread message for a reply run that changed nothing: with the plain reason when it failed or was cut short. */
export const noChangeMade = (reason: string | null) => reason === null ? NO_CHANGE_MADE : `${NO_CHANGE_MADE}: ${reason}`

export type IdeaEvent
  = | { type: 'evaluationStarted' }
    | { type: 'evaluationStopped' }
    | { type: 'proposalsSubmitted' }
    | { type: 'allDecided', used: boolean }
    | { type: 'discarded' }
    | { type: 'reopened' }

/** The state after `event`, or null when the pair is refused (S1). */
export function nextIdeaState(state: IdeaState, event: IdeaEvent): IdeaState | null {
  switch (event.type) {
    case 'evaluationStarted':
      return state === 'new' ? 'evaluating' : null
    case 'evaluationStopped':
      return state === 'evaluating' ? 'new' : null
    case 'proposalsSubmitted':
      return state === 'evaluating' ? 'proposed' : null
    case 'allDecided':
      if (state !== 'proposed') {
        return null
      }
      return event.used ? 'resolved' : 'archived'
    case 'discarded':
      return state === 'proposed' ? 'archived' : null
    case 'reopened':
      return state === 'archived' || state === 'resolved' ? 'new' : null
  }
}

/** An idea's title: the note's first non-empty line, cut to TITLE_MAX characters. */
export function titleFromNote(note: string): string {
  const line = note.split('\n').map(part => part.trim()).find(part => part.length > 0) ?? ''
  return line.length <= TITLE_MAX ? line : `${line.slice(0, TITLE_MAX - 1)}…`
}
