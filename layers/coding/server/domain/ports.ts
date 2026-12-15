import { Context, Data } from 'effect'
import type { Effect } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { SessionState } from '#layers/agents/shared/sessions'
import type { KnbunConfig } from './knbun-json'

/** A coding session's working copy as stored (M6 S2), with its agent session's state. */
export interface CodingSessionRecord {
  sessionId: string
  issueId: string | null
  projectId: string | null
  checkoutPath: string
  path: string
  branch: string
  baseCommit: string
  config: KnbunConfig
  /** When the setup commands ran; null while they are still to run. */
  setupAt: number | null
  prUrl: string | null
  createdAt: number
  endedAt: number | null
  /** The agent session's stored state. */
  sessionState: SessionState
}

export interface NewCodingSession {
  sessionId: string
  issueId: string
  projectId: string
  checkoutPath: string
  path: string
  branch: string
  baseCommit: string
  config: KnbunConfig
  createdAt: number
}

export interface CodingSessionRepository {
  /** Stores the row unless the issue already has an open one (not ended); false then. */
  insert(row: NewCodingSession): Promise<boolean>
  find(sessionId: string): Promise<CodingSessionRecord | undefined>
  /** The issue's rows whose working copy is not removed yet. */
  openForIssue(issueId: string): Promise<CodingSessionRecord[]>
  /** Rows whose working copy is not removed yet although their agent session is final. */
  openOfEndedSessions(): Promise<CodingSessionRecord[]>
  markSetupDone(sessionId: string, at: number): Promise<void>
  /** Marks the working copy removed; false when it already was. */
  markEnded(sessionId: string, at: number): Promise<boolean>
  /** Records the draft PR knbun opened from the session (M6 S5). */
  setPrUrl(sessionId: string, prUrl: string): Promise<void>
}

/** Why the push or the PR failed, in git's or gh's own words; the session stays open to try again. */
export class CodeHostFailed extends Data.TaggedError('CodeHostFailed')<{ readonly reason: string }> {}

/**
 * Where knbun pushes a coding session's branch and opens its draft PR (M6 S5, D1): knbun itself,
 * with the workstation's git and gh credentials, never an agent process. A fake in tests.
 */
export class CodeHost extends Context.Service<CodeHost, {
  /** Pushes `branch` from the worktree's git directory to the project's repository. */
  readonly push: (input: { gitDir: string, branch: string, repoUrl: string }) => Effect.Effect<void, CodeHostFailed>
  /** Opens a draft PR from `branch` into the repository's default branch; its URL. */
  readonly openPr: (input: { repoUrl: string, branch: string, title: string, body: string }) => Effect.Effect<string, CodeHostFailed>
}>()('knbun/coding/CodeHost') {}

export class CodingSessions extends Context.Service<CodingSessions, Effectful<CodingSessionRepository>>()('knbun/coding/CodingSessions') {}

/**
 * Whether this server can sandbox commands (M6 S1, L3 (d)): bubblewrap and socat, which the
 * Agent SDK's sandbox needs on Linux. A coding session does not start without them.
 */
export class SandboxCheck extends Context.Service<SandboxCheck, {
  readonly check: () => Promise<{ ok: true } | { ok: false, reason: string }>
}>()('knbun/coding/SandboxCheck') {}
