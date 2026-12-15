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
  HttpApiEndpoint.post('start', '/api/workspaces/:slug/issues/:identifier/coding', { params: issue, payload: StartCodingPayload, success: CreatedServerSession })
).middleware(JsonBody).middleware(Authentication) {}
