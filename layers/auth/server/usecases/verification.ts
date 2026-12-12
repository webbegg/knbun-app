import { Clock, Effect } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound } from '#layers/core/shared/errors'
import { escapeHtml } from '#layers/core/server/mail/mailer'
import type { MailMessage } from '#layers/core/server/mail/mailer'
import { Mail } from '#layers/core/server/mail/service'
import { EMAILS_PER_DAY, RESEND_COOLDOWN_MS, VERIFY_PREFIX, VERIFY_TTL_MS } from '../../shared/verification'
import { EmailVerifications, Users } from '../domain/ports'
import type { LinkPurpose } from '../domain/ports'
import { generateSecret, hashSecret, secretPattern } from '../domain/secrets'
import { PasswordHasher } from '../session/hasher'

const VERIFY_PATTERN = secretPattern(VERIFY_PREFIX)
const INVALID_LINK = 'This verification link is not valid'
const DAY_MS = 24 * 60 * 60 * 1000

function verificationEmail(name: string, link: string): Omit<MailMessage, 'to'> {
  return {
    subject: 'Verify your email for knbun',
    text: `Hi ${name},\n\nConfirm this is your email address by opening this link:\n\n${link}\n\nIt works for 24 hours. If you didn't sign up for knbun, ignore this email.\n`,
    html: `<p>Hi ${escapeHtml(name)},</p>`
      + `<p>Confirm this is your email address:</p>`
      + `<p><a href="${escapeHtml(link)}">Verify email</a></p>`
      + `<p>Or open this link: ${escapeHtml(link)}</p>`
      + `<p>It works for 24 hours. If you didn't sign up for knbun, ignore this email.</p>`
  }
}

function changeEmail(name: string, link: string): Omit<MailMessage, 'to'> {
  return {
    subject: 'Confirm your new email for knbun',
    text: `Hi ${name},\n\nTo use this address for your knbun account, open this link:\n\n${link}\n\nIt works for 24 hours. Until then your account keeps its current address. If you didn't ask for this, ignore this email.\n`,
    html: `<p>Hi ${escapeHtml(name)},</p>`
      + `<p>To use this address for your knbun account:</p>`
      + `<p><a href="${escapeHtml(link)}">Confirm new email</a></p>`
      + `<p>Or open this link: ${escapeHtml(link)}</p>`
      + `<p>It works for 24 hours. Until then your account keeps its current address. If you didn't ask for this, ignore this email.</p>`
  }
}

function changedNotice(name: string, email: string): Omit<MailMessage, 'to'> {
  return {
    subject: 'Your knbun email was changed',
    text: `Hi ${name},\n\nYour knbun account now uses ${email}, and this address no longer signs in.\n\nIf you didn't do this, someone else knows your password.\n`,
    html: `<p>Hi ${escapeHtml(name)},</p>`
      + `<p>Your knbun account now uses <strong>${escapeHtml(email)}</strong>, and this address no longer signs in.</p>`
      + `<p>If you didn't do this, someone else knows your password.</p>`
  }
}

/**
 * Creates a link (within the email limits) and mails it with `message`, pointing at
 * `appUrl`. The link is taken back if the email can't be sent, so the person can retry at
 * once. Fails with `MailUnavailable` when the provider refused it.
 */
const mailLink = Effect.fn('auth.mailLink')(function* (
  link: { userId: string, purpose: LinkPurpose, email: string },
  appUrl: string,
  message: (url: string) => Omit<MailMessage, 'to'>
) {
  const verifications = yield* EmailVerifications
  const mail = yield* Mail
  const now = yield* Clock.currentTimeMillis
  const token = generateSecret(VERIFY_PREFIX)
  const id = crypto.randomUUID()
  const tokenHash = yield* Effect.promise(() => hashSecret(token))
  const created = yield* verifications.create(
    { id, ...link, tokenHash, createdAt: now, expiresAt: now + VERIFY_TTL_MS },
    { cooldownMs: RESEND_COOLDOWN_MS, perDay: EMAILS_PER_DAY }
  )
  if (!created) {
    const { count } = yield* verifications.recent(link.userId, now - DAY_MS)
    return yield* new Conflict({
      message: count >= EMAILS_PER_DAY
        ? 'We\'ve sent you several emails today. Check your spam folder, or try again tomorrow.'
        : 'We just sent you an email. Wait a minute before asking for another.'
    })
  }
  // Nothing went out, so don't let this link count against the cooldown.
  yield* Effect.onError(
    mail.send({ to: link.email, ...message(`${appUrl}/verify-email/${token}`) }),
    () => verifications.delete(id)
  )
  return id
})

/** The human account `userId`, or `NotFound`. */
const humanAccount = Effect.fn('auth.humanAccount')(function* (userId: string) {
  const user = yield* (yield* Users).findById(userId)
  if (!user || user.kind !== 'human') {
    return yield* new NotFound({ message: 'Account not found' })
  }
  return user
})

/** Mails the account a fresh verification link to `appUrl`, unless it is already verified. */
export const sendVerificationEmail = Effect.fn('auth.sendVerificationEmail')(function* (userId: string, appUrl: string) {
  const user = yield* humanAccount(userId)
  if (user.emailVerified) {
    return { sent: false }
  }
  yield* mailLink({ userId, purpose: 'verify', email: user.email }, appUrl, url => verificationEmail(user.name, url))
  return { sent: true }
})

/**
 * Starts moving the account to `email`: checks the password, then mails a link to the new
 * address. The account keeps its address until the link is used; only the latest request
 * works. `email` must already be normalized (trimmed, lowercase), as the schema does.
 */
export const requestEmailChange = Effect.fn('auth.requestEmailChange')(function* (
  userId: string,
  input: { email: string, password: string },
  appUrl: string
) {
  const user = yield* humanAccount(userId)
  if (!(yield* (yield* PasswordHasher).verify(user.passwordHash, input.password))) {
    return yield* new Forbidden({ message: 'That password isn\'t right' })
  }
  if (input.email === user.email) {
    return yield* new Invalid({ message: 'That is already your email' })
  }
  if (yield* (yield* Users).findByEmail(input.email)) {
    return yield* new Conflict({ message: 'Another account uses that email' })
  }
  const id = yield* mailLink({ userId, purpose: 'change', email: input.email }, appUrl, url => changeEmail(user.name, url))
  yield* (yield* EmailVerifications).retireChanges(userId, id, yield* Clock.currentTimeMillis)
  return { sent: true as const }
})

/** Moves the account to the address of a 'change' link, then tells the old address. */
const applyChange = Effect.fn('auth.applyChange')(function* (link: { id: string, userId: string, email: string }, name: string) {
  const result = yield* (yield* EmailVerifications).applyChange(link.id, yield* Clock.currentTimeMillis)
  if (result === 'taken') {
    return yield* new Conflict({ message: 'Another account now uses that email. Ask for the change again with a different address.' })
  }
  if (!result) {
    return yield* new Conflict({ message: 'This verification link can no longer be used. Ask for a new one.' })
  }
  // The change is done; a lost notice must not make it look failed.
  yield* (yield* Mail).send({ to: result.previousEmail, ...changedNotice(name, link.email) }).pipe(
    Effect.catch(() => Effect.sync(() => console.error('[knbun] could not send the email-changed notice')))
  )
})

/**
 * Uses a verification link: verifies the account's address, or, for a 'change' link,
 * moves the account to the new one (returned as `email`). Following a used link again
 * is harmless.
 */
export const verifyEmail = Effect.fn('auth.verifyEmail')(function* (token: string) {
  const verifications = yield* EmailVerifications
  const link = VERIFY_PATTERN.test(token)
    ? yield* verifications.findByHash(yield* Effect.promise(() => hashSecret(token)))
    : undefined
  if (!link) {
    return yield* new NotFound({ message: INVALID_LINK })
  }
  const user = yield* (yield* Users).findById(link.userId)
  const ownsAddress = user?.email === link.email
  const done: { userId: string, email?: string } = link.purpose === 'change' ? { userId: link.userId, email: link.email } : { userId: link.userId }
  if (link.usedAt !== null && ownsAddress && user.emailVerified) {
    return done
  }
  if (link.expiresAt <= (yield* Clock.currentTimeMillis)) {
    return yield* new Conflict({ message: 'This verification link has expired. Ask for a new one.' })
  }
  if (link.purpose === 'change') {
    if (!user || user.kind !== 'human') {
      return yield* new NotFound({ message: INVALID_LINK })
    }
    yield* applyChange(link, user.name)
    return done
  }
  if (!ownsAddress || !(yield* verifications.consume(link.id, yield* Clock.currentTimeMillis))) {
    return yield* new Conflict({ message: 'This verification link can no longer be used. Ask for a new one.' })
  }
  return done
})
