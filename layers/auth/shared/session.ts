import { Context, Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema } from 'effect/http-api'
import type { CurrentEvent } from '#layers/core/shared/http'

/** The signed-in user, as the session cookie stores it. */
export const SessionUser = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  /** Missing in sessions from before verification existed; those accounts count as verified. */
  emailVerified: Schema.optionalKey(Schema.Boolean)
})
export type User = typeof SessionUser.Type

/** What the session cookie holds: `{ user }` once signed in, `{}` otherwise. */
export const SessionData = Schema.Struct({ user: Schema.optionalKey(SessionUser) })
export type SessionData = typeof SessionData.Type

/** The user an authenticated endpoint runs for. */
export class CurrentUser extends Context.Service<CurrentUser, User>()('knbun/auth/CurrentUser') {}

/** Requires a signed-in session (cookie), else 401. Bearer tokens are never accepted here. */
export class Authentication extends HttpApiMiddleware.Service<Authentication, {
  provides: CurrentUser
  requires: CurrentEvent
}>()('knbun/auth/Authentication') {}

/**
 * The session the SPA loads at startup: GET is public and answers `{}` when signed out;
 * DELETE signs out and is idempotent.
 */
export class SessionApi extends HttpApiGroup.make('session').add(
  HttpApiEndpoint.get('get', '/api/auth/session', { success: SessionData }),
  HttpApiEndpoint.delete('clear', '/api/auth/session', { success: HttpApiSchema.NoContent })
) {}
