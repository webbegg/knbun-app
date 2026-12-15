/** An issue's readiness row: scored, abstained (earlier scores kept), or a check waiting (M5 S2). */
export const READINESS_STATES = ['scored', 'abstained', 'pending'] as const
export type ReadinessState = (typeof READINESS_STATES)[number]

/** What a triage suggestion proposes (M5 S6). */
export const SUGGESTION_FIELDS = ['project', 'labels', 'priority', 'duplicate'] as const
export type SuggestionField = (typeof SUGGESTION_FIELDS)[number]

export const SUGGESTION_STATES = ['pending', 'accepted', 'dismissed'] as const
export type SuggestionState = (typeof SUGGESTION_STATES)[number]

/** A description proposal's life (M5 S5): edited means accepted with the person's changes. */
export const DESCRIPTION_PROPOSAL_STATES = ['pending', 'accepted', 'edited', 'rejected'] as const
export type DescriptionProposalState = (typeof DESCRIPTION_PROPOSAL_STATES)[number]
