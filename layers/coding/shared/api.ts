import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { CreatedServerSession, PROMPT_MAX } from '#layers/agents/shared/sessions'

/** Starts a coding session (M6 S1): the person's optional instructions, and their confirmation for an issue that isn't Ready. */
export const StartCodingPayload = Schema.Struct({
  prompt: Schema.optionalKey(Schema.Trim.check(Schema.isMaxLength(PROMPT_MAX, { message: `Use at most ${PROMPT_MAX} characters` }))),
  confirmNotReady: Schema.optionalKey(Schema.Boolean)
})
export type StartCodingInput = typeof StartCodingPayload.Type

const issue = { slug: Schema.String, identifier: Schema.String }
const session = { slug: Schema.String, sessionId: Schema.String }

/** A changed file's patch is not shown past this size, nor past `DIFF_FILES_MAX` files (M6 S5). */
export const PATCH_MAX = 100_000
export const DIFF_FILES_MAX = 300
export const PR_TITLE_MAX = 256
export const PR_BODY_MAX = 10_000

export const CODING_FILE_STATUSES = ['added', 'modified', 'deleted', 'renamed'] as const

/** One changed file of a working copy against its base. */
export const CodingDiffFile = Schema.Struct({
  path: Schema.String,
  /** The path before a rename; null otherwise. */
  oldPath: Schema.NullOr(Schema.String),
  status: Schema.Literals(CODING_FILE_STATUSES),
  insertions: Schema.Number,
  deletions: Schema.Number,
  binary: Schema.Boolean,
  /** The unified patch; null when binary or `tooLarge`. */
  patch: Schema.NullOr(Schema.String),
  tooLarge: Schema.Boolean
})
export type CodingDiffFile = typeof CodingDiffFile.Type

/**
 * A coding session's changes (M6 S5): its working copy against the commit it started from,
 * untracked files included. Once the session has ended its copy is gone: `open` is false and
 * `files` is empty, and `prUrl` is the draft PR knbun opened from it, if any.
 */
export const CodingDiff = Schema.Struct({
  sessionId: Schema.String,
  branch: Schema.String,
  baseCommit: Schema.String,
  open: Schema.Boolean,
  prUrl: Schema.NullOr(Schema.String),
  /** `knbun.json`'s test commands, which the PR body lists. */
  testCommands: Schema.Array(Schema.String),
  /** At most `DIFF_FILES_MAX`; the rest are `omitted`, counted in `totals` only. */
  files: Schema.Array(CodingDiffFile),
  omitted: Schema.Number,
  totals: Schema.Struct({ files: Schema.Number, insertions: Schema.Number, deletions: Schema.Number })
})
export type CodingDiff = typeof CodingDiff.Type

/** Open PR (M6 S5): a title (by default `<identifier>: <issue title>`) and extra body text. */
export const OpenPrPayload = Schema.Struct({
  title: Schema.optionalKey(Schema.Trim.check(Schema.isMinLength(1, { message: 'Give the PR a title' }), Schema.isMaxLength(PR_TITLE_MAX, { message: `Use at most ${PR_TITLE_MAX} characters` }))),
  body: Schema.optionalKey(Schema.Trim.check(Schema.isMaxLength(PR_BODY_MAX, { message: `Use at most ${PR_BODY_MAX} characters` })))
})
export type OpenPrInput = typeof OpenPrPayload.Type

export const OpenedPr = Schema.Struct({ prUrl: Schema.String })
export const DiscardedCoding = Schema.Struct({ discarded: Schema.Boolean })

/**
 * Coding sessions (M6). `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class CodingApi extends HttpApiGroup.make('coding').add(
  /**
   * Owners and admins, on an issue whose project has a repository. 409 with a `reason`:
   * `NoRepository`, `NotReady` (unless `confirmNotReady`), `CodingRunning` (one open per issue),
   * `SandboxUnavailable` (no bubblewrap or socat), `RepositoryUnavailable`, `InvalidKnbunJson`
   * (naming the field) or `WorkingCopyFailed`; M3's refusals apply too.
   */
  HttpApiEndpoint.post('start', '/api/workspaces/:slug/issues/:identifier/coding', { params: issue, payload: StartCodingPayload, success: CreatedServerSession }),
  /** Members who can see the session: its changes (M6 S5). */
  HttpApiEndpoint.get('diff', '/api/workspaces/:slug/coding/:sessionId/diff', { params: session, success: CodingDiff }),
  /**
   * Owners and admins: knbun commits the changes, pushes the branch and opens a draft PR, links
   * it on the issue and ends the session (M6 S5, D1). 409 with a `reason`: `CodingRunning` (a run
   * is going), `NothingToCommit`, `NestedRepository` (a repository inside the working copy),
   * `CodingEnded`, or `PushFailed` and `PrFailed`, which leave the session open to try again.
   */
  HttpApiEndpoint.post('openPr', '/api/workspaces/:slug/coding/:sessionId/pr', { params: session, payload: OpenPrPayload, success: OpenedPr }),
  /** Owners and admins: ends the session and removes its working copy and branch (M6 S5). 409 `CodingRunning` while a run is going. */
  HttpApiEndpoint.post('discard', '/api/workspaces/:slug/coding/:sessionId/discard', { params: session, success: DiscardedCoding })
).middleware(JsonBody).middleware(Authentication) {}
