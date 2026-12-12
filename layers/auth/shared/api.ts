import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { ChangeEmailPayload, LoginPayload, PublicUser, SignupPayload } from './schemas'
import { VerifyEmailPayload, VerifyEmailResult } from './verification'
import { Authentication } from './session'

/**
 * Accounts: signing up and in (public), verifying an email (public: the link is the proof),
 * and, signed in, resending the verification email and changing the email. The signed-in
 * endpoints check the session before the body type (`JsonBody` listed before
 * `Authentication`, see `JsonBody`), so anonymous callers get 401.
 */
export class AuthApi extends HttpApiGroup.make('auth').add(
  HttpApiEndpoint.post('signup', '/api/auth/signup', { payload: SignupPayload, success: PublicUser }),
  HttpApiEndpoint.post('login', '/api/auth/login', { payload: LoginPayload, success: PublicUser }),
  HttpApiEndpoint.post('verifyEmail', '/api/auth/verify-email', { payload: VerifyEmailPayload, success: VerifyEmailResult }),
  HttpApiEndpoint.post('resendVerification', '/api/auth/verify-email/resend', { success: Schema.Struct({ sent: Schema.Boolean }) })
    .middleware(Authentication),
  HttpApiEndpoint.post('changeEmail', '/api/auth/email-change', { payload: ChangeEmailPayload, success: Schema.Struct({ sent: Schema.Literal(true) }) })
    .middleware(JsonBody)
    .middleware(Authentication)
) {}
