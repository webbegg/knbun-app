import { Cause, Effect, Exit } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Unauthorized, isDomainFailure } from '#layers/core/shared/errors'
import { CurrentEvent } from '#layers/core/shared/http'
import { Api } from '#layers/core/shared/api'
import { respondErrors } from '#layers/core/server/http/errors'
import { AppUrl, RequestIp } from '#layers/core/server/http/request-context'
import { CurrentUser } from '#layers/auth/shared/session'
import { SessionStore } from '../session/session'
import { logIn, signUp } from '../usecases/auth'
import { requestEmailChange, sendVerificationEmail, verifyEmail } from '../usecases/verification'
import { EMAIL_CHANGE_FAILURES, LOGIN_FAILURES_PER_ACCOUNT, LOGIN_FAILURES_PER_IP, SIGNUP_LIMIT, takeAttempt } from './limits'

/** A wrong password (or unknown email): the only login failure that counts toward the limits. */
const isWrongPassword = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof Unauthorized

/** A refusal the person caused (wrong password, address taken…), not a mail or server failure. */
const isRefusal = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) {
    return false
  }
  const error = Cause.squash(exit.cause)
  return isDomainFailure(error) && error._tag !== 'MailUnavailable'
}

export const AuthHandlers = HttpApiBuilder.group(Api, 'auth', Effect.fn(function* (handlers) {
  const store = yield* SessionStore
  const requestIp = yield* RequestIp
  const appUrl = yield* AppUrl
  return handlers
    .handle('signup', ({ payload }) => respondErrors(Effect.gen(function* () {
      const event = yield* CurrentEvent
      // Every well-formed attempt counts, failed ones too (they probe which emails have accounts).
      yield* takeAttempt([['signup', SIGNUP_LIMIT, requestIp.of(event)]], 'Too many sign-ups from your network. Try again later.')
      const user = yield* signUp(payload)
      // Replaces, doesn't merge, any previous session.
      yield* store.write(event, { user })
      // The account exists either way; they can ask for the email again.
      yield* Effect.flatMap(appUrl.of(event), url => sendVerificationEmail(user.id, url)).pipe(
        Effect.catchCause(cause => Effect.sync(() => console.error('[knbun] could not send the verification email', Cause.pretty(cause))))
      )
      return user
    })))
    .handle('login', ({ payload }) => respondErrors(Effect.gen(function* () {
      const event = yield* CurrentEvent
      const ip = requestIp.of(event)
      // Count the attempt before checking the password (which is slow), so parallel guesses
      // can't all get past the limit; take it back unless the password turns out wrong.
      const release = yield* takeAttempt([
        ['login-failures-account', LOGIN_FAILURES_PER_ACCOUNT, `${ip} ${payload.email}`],
        ['login-failures-ip', LOGIN_FAILURES_PER_IP, ip]
      ], 'Too many failed attempts. Wait a few minutes and try again.')
      const user = yield* logIn(payload).pipe(Effect.onExit(exit => isWrongPassword(exit) ? Effect.void : release))
      // Replaces, doesn't merge, any previous session.
      yield* store.write(event, { user })
      return user
    })))
    // No session needed: the link is the proof, and it may be opened in another browser.
    // It never signs anyone in; it only updates the session of the account it verified.
    .handle('verifyEmail', ({ payload }) => respondErrors(Effect.gen(function* () {
      const event = yield* CurrentEvent
      const { userId, email } = yield* verifyEmail(payload.token)
      const { user } = yield* store.read(event)
      const signedIn = user?.id === userId
      if (user && signedIn) {
        yield* store.write(event, { user: { ...user, emailVerified: true, ...email ? { email } : {} } })
      }
      return { verified: true as const, signedIn, ...email ? { email } : {} }
    })))
    .handle('resendVerification', () => respondErrors(Effect.gen(function* () {
      const event = yield* CurrentEvent
      const user = yield* CurrentUser
      const result = yield* sendVerificationEmail(user.id, yield* appUrl.of(event))
      if (!result.sent) {
        // Verified meanwhile (say, in another browser): bring this session up to date.
        yield* store.write(event, { user: { ...user, emailVerified: true } })
      }
      return result
    })))
    // Mails a link to the new address; the account keeps its address until the link is used.
    .handle('changeEmail', ({ payload }) => respondErrors(Effect.gen(function* () {
      const event = yield* CurrentEvent
      const user = yield* CurrentUser
      // Count the attempt before checking the password (which is slow), so parallel guesses
      // can't all get past the limit. Refusals keep it, so "that address is taken" can't be
      // used to look up many addresses; a sent link or a mail failure gives it back.
      const release = yield* takeAttempt(
        [['email-change-failures', EMAIL_CHANGE_FAILURES, user.id]],
        'Too many attempts. Wait a few minutes and try again.'
      )
      return yield* Effect.flatMap(appUrl.of(event), url => requestEmailChange(user.id, payload, url)).pipe(
        Effect.onExit(exit => isRefusal(exit) ? Effect.void : release)
      )
    })))
}))
