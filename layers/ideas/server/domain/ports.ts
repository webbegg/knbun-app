import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { ExtractedReference } from '../../shared/references'
import type { SessionState } from '#layers/agents/shared/sessions'
import type { IdeaDetail, IdeaFilter, IdeaSummary } from '../../shared/domain'
import type { IdeaState } from '../../shared/ideas'
import type { ProposalPayload } from '../../shared/proposals'

export interface NewIdea {
  id: string
  workspaceId: string
  createdBy: string
  clientKey: string
  title: string
  note: string
  /** When the retry job should start it if the background start was lost (D10). */
  retryAt: number | null
  /** Epoch ms, from the use-case's clock. */
  at: number
}

/** The capture limit: at most `max` ideas created in the workspace since `since` (epoch ms). */
export interface CaptureLimit {
  max: number
  since: number
}

/** What starting an evaluation needs to know about an idea. */
export interface IdeaStart {
  id: string
  workspaceId: string
  workspaceSlug: string
  title: string
  state: IdeaState
  round: number
  /** A project the next session keeps among its candidates (S11's Reopen). */
  forcedProjectId: string | null
  createdBy: string | null
  updatedAt: number
}

/** One of an idea's sessions, newest first. */
export interface IdeaSession {
  id: string
  state: SessionState
  runningSince: number | null
  createdAt: number
}

/** A proposal as stored (the idea's `round` is read in the same statement). */
export interface NewProposal {
  id: string
  kind: 'enrich_project' | 'create_issues' | 'new_project' | 'discard'
  why: string
  changes: readonly string[]
  axes: unknown
  payload: ProposalPayload
}

/** What a state change writes besides the state (`undefined` leaves a column as it is). */
export interface IdeaPatch {
  at: number
  note?: string | null
  retryAt?: number | null
  archivedReason?: string | null
}

/** Ideas with their references, proposals and evaluation (M4 S2). */
export interface IdeaRepository {
  /** The idea a device already stored under `clientKey`, if any. */
  findByClientKey(workspaceId: string, clientKey: string): Promise<string | undefined>
  /**
   * Adds the idea and its references unless the workspace is at the capture limit (checked
   * in the same statement): `limit`; or the `clientKey` is taken meanwhile: `duplicate`.
   */
  capture(idea: NewIdea, references: readonly ExtractedReference[], limit: CaptureLimit): Promise<'created' | 'limit' | 'duplicate'>
  /** When the oldest capture of the workspace since `since` happened (epoch ms). */
  oldestCaptureSince(workspaceId: string, since: number): Promise<number | undefined>
  /** Newest first, at most `limit`. */
  list(workspaceId: string, filter: IdeaFilter, limit: number): Promise<IdeaSummary[]>
  find(workspaceId: string, id: string): Promise<IdeaDetail | undefined>
  /** Who captured it, for the delete check; undefined if it is not in the workspace. */
  capturer(workspaceId: string, id: string): Promise<{ createdBy: string | null } | undefined>
  /** Deletes it, nulling the links that have no foreign key (sessions, revisions). False if it was gone. */
  delete(id: string): Promise<boolean>

  // Evaluation (M4 S4).

  startInfo(id: string): Promise<IdeaStart | undefined>
  /**
   * The atomic claim: one conditional update, `new` → `evaluating`, `round + 1`, the note and
   * `retry_at` cleared. Undefined when the idea is not `new` (someone else claimed it).
   */
  claim(id: string, at: number): Promise<{ round: number, forcedProjectId: string | null } | undefined>
  /** Moves the idea from `from` to `to`, only while it is still in `from`. False if it moved or is gone. */
  transition(id: string, from: IdeaState, to: IdeaState, patch: IdeaPatch): Promise<boolean>
  /** Sets `retry_at` of a `new` idea. */
  setRetryAt(id: string, retryAt: number | null, at: number): Promise<boolean>
  clearForcedProject(id: string): Promise<void>
  /** `new` ideas whose `retry_at` has passed, oldest due first. */
  dueForRetry(now: number, limit: number): Promise<string[]>
  /** Ideas `evaluating` since before `before` (by `updated_at`), the sweeper's candidates. */
  staleEvaluating(before: number, limit: number): Promise<string[]>
  /** The idea's sessions, newest first. */
  sessionsOf(id: string): Promise<IdeaSession[]>
  /**
   * Stores the proposals as `pending` with the idea's current round, sets its `answer` and
   * `research_doc_id`, and moves it `evaluating` → `proposed`, all together and only while it
   * is `evaluating`. False when it is not.
   */
  submitProposals(ideaId: string, submission: { sessionId: string, answer: string, researchDocId: string, proposals: readonly NewProposal[], at: number }): Promise<boolean>
}

// The same port for Effect use-cases. A database failure is a defect.
export class Ideas extends Context.Service<Ideas, Effectful<IdeaRepository>>()('knbun/ideas/Ideas') {}
