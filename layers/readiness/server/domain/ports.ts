import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { ReadinessScores, ReadinessVerdict } from '../../shared/readiness'
import type { ReadinessState } from '../../shared/domain'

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

/** Readiness rows, one per issue, beside it (M5 S2, D4). */
export interface ReadinessRepository {
  find(issueId: string): Promise<ReadinessRecord | undefined>
  /** Stores a score (state `scored`), replacing the last one and clearing a waiting check. */
  saveScore(issueId: string, score: NewScore): Promise<void>
  /** The model gave no usable answer: `abstained` with why, the last scores kept, the waiting check cleared. */
  saveAbstain(issueId: string, abstain: { reason: string, at: number }): Promise<void>
  /** A check is waiting (`pending`, `requested_at`), the last scores kept. */
  markPending(issueId: string, at: number): Promise<void>
}

export class Readiness extends Context.Service<Readiness, Effectful<ReadinessRepository>>()('knbun/readiness/Readiness') {}
