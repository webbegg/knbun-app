import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { ReadinessScores, ReadinessVerdict } from '../../shared/readiness'
import type { DescriptionProposalState, ReadinessState } from '../../shared/domain'
import type { WorkflowStateType } from '#layers/workspace/shared/domain'

/** An issue's readiness as stored (M5 S2). */
export interface ReadinessRecord {
  issueId: string
  state: ReadinessState
  /** Null until a first score; an abstain or a pending check keeps the last ones. */
  scores: ReadinessScores | null
  total: number | null
  verdict: ReadinessVerdict | null
  abstainReason: string | null
  scoredTextHash: string | null
  scoredAt: number | null
  requestedAt: number | null
  runId: string | null
}

export interface NewScore {
  scores: ReadinessScores
  total: number
  verdict: ReadinessVerdict
  /** A hash of the title and description that were scored. */
  textHash: string
  runId: string | null
  at: number
}

/** What scoring reads of an issue, fresh at scoring time (M5 S3). */
export interface IssueForScoring {
  issueId: string
  workspaceId: string
  teamId: string
  teamKey: string
  number: number
  title: string
  description: string
  stateType: WorkflowStateType
  /** In the trash: never scored. */
  deleted: boolean
  /** When the issue last changed (epoch ms): a research session's proposal needs it unchanged since the session started. */
  updatedAt: number
}

/** A research session's proposed description for an issue (M5 S5). */
export interface DescriptionProposalRecord {
  id: string
  issueId: string
  sessionId: string | null
  researchDoc: { id: string, title: string } | null
  baseDescription: string
  description: string
  why: string
  state: DescriptionProposalState
  rejectReason: string | null
  decidedBy: string | null
  decidedAt: number | null
  createdAt: number
}

export interface NewDescriptionProposal {
  id: string
  sessionId: string
  researchDocId: string
  baseDescription: string
  description: string
  why: string
  at: number
}

/** Readiness rows, one per issue, beside it (M5 S2, D4). */
export interface ReadinessRepository {
  /** The issue's pending description proposal, if any (at most one). */
  pendingProposal(issueId: string): Promise<DescriptionProposalRecord | undefined>
  findProposal(issueId: string, id: string): Promise<DescriptionProposalRecord | undefined>
  /** Stores the proposal as the issue's pending one, in one batch dropping a pending one it replaces. */
  replacePendingProposal(issueId: string, proposal: NewDescriptionProposal): Promise<void>
  /** Decides a pending proposal; false when it is no longer pending. */
  decideProposal(id: string, decision: { state: 'accepted' | 'edited' | 'rejected', decidedBy: string, at: number, rejectReason?: string | null }): Promise<boolean>
  issueForScoring(issueId: string): Promise<IssueForScoring | undefined>
  /** Issues with a check waiting, oldest request first, at most `limit`. */
  pendingIssues(limit: number): Promise<string[]>
  /** The verdicts of a team's scored issues that are not in the trash, by issue id. */
  teamVerdicts(teamId: string): Promise<Record<string, ReadinessVerdict>>
  find(issueId: string): Promise<ReadinessRecord | undefined>
  /** Stores a score (state `scored`), replacing the last one and clearing a waiting check. */
  saveScore(issueId: string, score: NewScore): Promise<void>
  /** The model gave no usable answer: `abstained` with why, the last scores kept, the waiting check cleared. */
  saveAbstain(issueId: string, abstain: { reason: string, at: number }): Promise<void>
  /** A check is waiting (`pending`, `requested_at`), the last scores kept. */
  markPending(issueId: string, at: number): Promise<void>
  /** Drops a waiting check that will never run (its issue is in the trash): back to the last scores, or no row. */
  cancelPending(issueId: string): Promise<void>
}

export class Readiness extends Context.Service<Readiness, Effectful<ReadinessRepository>>()('knbun/readiness/Readiness') {}
