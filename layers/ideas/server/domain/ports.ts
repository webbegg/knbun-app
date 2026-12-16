import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { ExtractedReference } from '../../shared/references'
import type { SessionState } from '#layers/agents/shared/sessions'
import type { AsideDraft, IdeaDetail, IdeaFilter, IdeaSuggestion, IdeaSummary } from '../../shared/domain'
import type { IdeaState, MessageAuthorKind, ProposalKind, ProposalState } from '../../shared/ideas'
import type { AppliedItem, ProposalPayload } from '../../shared/proposals'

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
  /** The proposal a reply run is about right now (S9). */
  replyingProposalId: string | null
  /** The candidate projects the open evaluation started with; null when none was stored. */
  candidateProjectIds: readonly string[] | null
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

/** A proposal as the decision needs it. */
export interface StoredProposal {
  id: string
  ideaId: string
  round: number
  kind: ProposalKind
  state: ProposalState
  why: string
  changes: readonly string[]
  axes: unknown
  payload: ProposalPayload
  applied: readonly AppliedItem[]
  rejectReason: string | null
  /** Put aside (S9). */
  aside: boolean
  /** The stored payload is the person's edit (a failed edited accept), so the final state is `edited` even without new edits. */
  edited: boolean
  applyError: string | null
}

/** One message in a proposal's thread (S9). */
export interface NewMessage {
  id: string
  authorKind: MessageAuthorKind
  authorId: string | null
  body: string
  /** Epoch ms. */
  at: number
}

/** A revised proposal (S9): what replaces the stored one, and the agent's note. */
export interface ProposalRevision {
  why: string
  changes: readonly string[]
  axes: unknown
  payload: ProposalPayload
  /** Epoch ms. */
  at: number
  note: NewMessage
}

/** What deciding a proposal writes (S6). */
export interface ProposalDecision {
  state: 'accepted' | 'edited' | 'rejected'
  decidedBy: string
  /** Epoch ms. */
  at: number
  rejectReason?: string | null
  /** The payload as approved, when the person edited it. */
  payload?: ProposalPayload
  /** What accepting created. */
  applied?: readonly AppliedItem[]
  /** Also rejects the idea's other pending proposals of the round, with this reason (an accepted discard). */
  rejectOthers?: string
}

/** What a state change writes besides the state (`undefined` leaves a column as it is). */
export interface IdeaPatch {
  at: number
  note?: string | null
  retryAt?: number | null
  archivedReason?: string | null
  /** The project the next session keeps among its candidates (S11's Reopen). */
  forcedProjectId?: string | null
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
  /** Stores the candidates the open evaluation started with, or forgets them (null) when it is over (backlog A2). */
  setCandidates(id: string, projectIds: readonly string[] | null): Promise<void>
  /** `new` ideas whose `retry_at` has passed, oldest due first. */
  dueForRetry(now: number, limit: number): Promise<string[]>
  /** Ideas `evaluating` since before `before` (by `updated_at`), the sweeper's candidates. */
  staleEvaluating(before: number, limit: number): Promise<string[]>
  /** `proposed` ideas whose current round has proposals and none pending: a decision committed but its resolution did not (R4-001). Oldest first. */
  undecidedResolution(limit: number): Promise<string[]>
  /** The idea's sessions, newest first. */
  sessionsOf(id: string): Promise<IdeaSession[]>
  /**
   * Stores the proposals as `pending` with the idea's current round, sets its `answer` and
   * `research_doc_id`, and moves it `evaluating` → `proposed`, all together and only while it
   * is `evaluating`. False when it is not.
   */
  /** Undefined when the idea has no such proposal. */
  findProposal(ideaId: string, proposalId: string): Promise<StoredProposal | undefined>
  /** The idea's proposals of `round`: what the decision rules look at. */
  roundProposals(ideaId: string, round: number): Promise<{ id: string, kind: ProposalKind, state: ProposalState }[]>
  /** Records what has been applied so far (and the edited payload) while the proposal stays pending; `applyError` null clears it. */
  recordProgress(proposalId: string, progress: { applied: readonly AppliedItem[], applyError: string | null, edited: boolean, payload?: ProposalPayload }): Promise<void>
  /**
   * Decides a pending proposal in one batch, only while the idea is `proposed` and the
   * proposal is of its current round: false when it is not (decided meanwhile, a newer round).
   */
  decideProposal(ideaId: string, proposalId: string, decision: ProposalDecision): Promise<boolean>
  // Replies, revisions and putting aside (M4 S9).

  /**
   * Stores the person's reply and marks the proposal as being replied to, together, only while
   * the idea is `proposed` and no reply is under way. False when it is not.
   */
  startReply(ideaId: string, proposalId: string, message: NewMessage): Promise<boolean>
  /** Takes back a reply whose run could not start: its message goes and the marker clears. */
  cancelReply(ideaId: string, messageId: string): Promise<void>
  /** Clears the reply marker unconditionally: a run's end (its session still runs, so no other reply can have started). */
  clearReply(ideaId: string): Promise<void>
  /**
   * Clears a marker found with no run behind it, in one statement: only while it still equals
   * `marker` (the value read) and no non-final session of the idea runs. False when it did not apply.
   */
  clearStaleReply(ideaId: string, marker: string): Promise<boolean>
  /** The newest message in the proposal's thread. */
  latestMessage(proposalId: string): Promise<{ authorKind: MessageAuthorKind } | undefined>
  /** Adds a message to the proposal's thread. */
  addMessage(proposalId: string, message: NewMessage): Promise<void>
  /**
   * Replaces a pending current-round proposal with its revision in one batch: the previous
   * version goes to `previous`, it comes back from aside, and the note joins its thread. False
   * when the proposal is not pending in the idea's current round.
   */
  reviseProposal(ideaId: string, proposalId: string, revision: ProposalRevision): Promise<boolean>
  /** Adds the agent's note to the thread of a pending current-round proposal, changing nothing else. False when it is not. */
  settleProposal(ideaId: string, proposalId: string, message: NewMessage): Promise<boolean>
  /** Puts a pending current-round proposal aside with its draft (`null`: none), or brings it back (`false`). False when it is not such a proposal. */
  setAside(ideaId: string, proposalId: string, aside: { draft: AsideDraft | null } | false): Promise<boolean>
  // Resurfacing (M4 S11).

  /** The workspace's archived ideas, the most recently archived first (by `updated_at`), at most `limit`. */
  recentlyArchived(workspaceId: string, limit: number): Promise<{ id: string, title: string, answer: string | null, archivedReason: string | null }[]>
  /**
   * Suggests the archived ideas of the workspace for the project, ignoring pairs already stored
   * (dismissed ones included). Returns the ideas newly suggested.
   */
  addSuggestions(workspaceId: string, projectId: string, ideaIds: readonly string[], at: number): Promise<string[]>
  /** The project's undismissed suggestions whose idea is still archived, newest suggestion first. */
  suggestionsFor(projectId: string): Promise<IdeaSuggestion[]>
  /** Whether the idea is suggested for the project and not dismissed. */
  hasSuggestion(projectId: string, ideaId: string): Promise<boolean>
  /**
   * Takes the project's resurfacing hour at `at` unless one was taken within `windowMs` before
   * it: a single statement, so of racing triggers (in any process) one wins (backlog A7).
   */
  claimResurfacing(projectId: string, at: number, windowMs: number): Promise<boolean>
  /** Gives back the hour taken at `at`, if it is still that one. */
  releaseResurfacing(projectId: string, at: number): Promise<void>
  /** Settles an undismissed suggestion (Dismiss, or a Reopen that acted on it). False if there is none. */
  dismissSuggestion(projectId: string, ideaId: string, at: number): Promise<boolean>
  submitProposals(ideaId: string, submission: { sessionId: string, answer: string, researchDocId: string, proposals: readonly NewProposal[], at: number }): Promise<boolean>
}

// The same port for Effect use-cases. A database failure is a defect.
export class Ideas extends Context.Service<Ideas, Effectful<IdeaRepository>>()('knbun/ideas/Ideas') {}
