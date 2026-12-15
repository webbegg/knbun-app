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

export const NOTE_MAX = 4000
export const TITLE_MAX = 80
export const ANSWER_MAX = 300
export const REFERENCES_MAX = 10
export const REFERENCE_URL_MAX = 2000
export const REFERENCE_TITLE_MAX = 200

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
