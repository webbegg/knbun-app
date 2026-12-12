import { conflict, forbidden, invalid, notFound } from '#layers/core/shared/errors'
import { escapeHtml } from '#layers/core/server/mail/mailer'
import type { Mailer, MailMessage } from '#layers/core/server/mail/mailer'
import { EMAILS_PER_DAY, RESEND_COOLDOWN_MS, VERIFY_PREFIX, VERIFY_TTL_MS } from '../../shared/verification'
import type { EmailVerificationRepository, LinkPurpose, PasswordHasher, UserRepository } from '../domain/ports'
import { generateSecret, hashSecret, secretPattern } from './secrets'

export interface VerificationDeps {
  users: Pick<UserRepository, 'findById'>
  verifications: EmailVerificationRepository
  mailer: Mailer
  /** Origin the link points at, e.g. https://knbun.example.com. */
  appUrl: string
  now?: () => number
}

export interface EmailChangeDeps extends VerificationDeps {
  users: Pick<UserRepository, 'findById' | 'findByEmail'>
  hasher: Pick<PasswordHasher, 'verify'>
}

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
 * Creates a link (within the email limits) and mails it with `message`. The link is
 * taken back if the email can't be sent, so the person can retry at once.
 */
async function mailLink(
  deps: VerificationDeps,
  link: { userId: string, purpose: LinkPurpose, email: string },
  message: (url: string) => Omit<MailMessage, 'to'>
): Promise<string> {
  const now = (deps.now ?? Date.now)()
  const token = generateSecret(VERIFY_PREFIX)
  const id = crypto.randomUUID()
  const created = await deps.verifications.create(
    { id, ...link, tokenHash: await hashSecret(token), createdAt: now, expiresAt: now + VERIFY_TTL_MS },
    { cooldownMs: RESEND_COOLDOWN_MS, perDay: EMAILS_PER_DAY }
  )
  if (!created) {
    const { count } = await deps.verifications.recent(link.userId, now - DAY_MS)
    throw conflict(count >= EMAILS_PER_DAY
      ? 'We\'ve sent you several emails today. Check your spam folder, or try again tomorrow.'
      : 'We just sent you an email. Wait a minute before asking for another.')
  }
  try {
    await deps.mailer.send({ to: link.email, ...message(`${deps.appUrl}/verify-email/${token}`) })
  } catch (error) {
    // Nothing went out, so don't let this link count against the cooldown.
    await deps.verifications.delete(id)
    throw error
  }
  return id
}

/** Mails the account a fresh verification link, unless it is already verified. */
export async function sendVerificationEmail(deps: VerificationDeps, userId: string): Promise<{ sent: boolean }> {
  const user = await deps.users.findById(userId)
  if (!user || user.kind !== 'human') {
    throw notFound('Account not found')
  }
  if (user.emailVerified) {
    return { sent: false }
  }
  await mailLink(deps, { userId, purpose: 'verify', email: user.email }, url => verificationEmail(user.name, url))
  return { sent: true }
}

/**
 * Starts moving the account to `email`: checks the password, then mails a link to the new
 * address. The account keeps its address until the link is used; only the latest request
 * works. `email` must already be normalized (trimmed, lowercase), as the schema does.
 */
export async function requestEmailChange(
  deps: EmailChangeDeps,
  userId: string,
  input: { email: string, password: string }
): Promise<{ sent: true }> {
  const user = await deps.users.findById(userId)
  if (!user || user.kind !== 'human') {
    throw notFound('Account not found')
  }
  if (!await deps.hasher.verify(user.passwordHash, input.password)) {
    throw forbidden('That password isn\'t right')
  }
  if (input.email === user.email) {
    throw invalid('That is already your email')
  }
  if (await deps.users.findByEmail(input.email)) {
    throw conflict('Another account uses that email')
  }
  const id = await mailLink(deps, { userId, purpose: 'change', email: input.email }, url => changeEmail(user.name, url))
  await deps.verifications.retireChanges(userId, id, (deps.now ?? Date.now)())
  return { sent: true }
}

/** Moves the account to the address of a 'change' link, then tells the old address. */
async function applyChange(deps: VerificationDeps, link: { id: string, userId: string, email: string }, name: string) {
  const result = await deps.verifications.applyChange(link.id, (deps.now ?? Date.now)())
  if (result === 'taken') {
    throw conflict('Another account now uses that email. Ask for the change again with a different address.')
  }
  if (!result) {
    throw conflict('This verification link can no longer be used. Ask for a new one.')
  }
  try {
    await deps.mailer.send({ to: result.previousEmail, ...changedNotice(name, link.email) })
  } catch (error) {
    // The change is done; a lost notice must not make it look failed.
    console.error('[knbun] could not send the email-changed notice', error)
  }
}
/**
 * Uses a verification link: verifies the account's address, or, for a 'change' link,
 * moves the account to the new one (returned as `email`). Following a used link again
 * is harmless.
 */
export async function verifyEmail(deps: VerificationDeps, token: string): Promise<{ userId: string, email?: string }> {
  const link = VERIFY_PATTERN.test(token) ? await deps.verifications.findByHash(await hashSecret(token)) : undefined
  if (!link) {
    throw notFound(INVALID_LINK)
  }
  const user = await deps.users.findById(link.userId)
  const ownsAddress = user?.email === link.email
  const done = link.purpose === 'change' ? { userId: link.userId, email: link.email } : { userId: link.userId }
  if (link.usedAt !== null && ownsAddress && user.emailVerified) {
    return done
  }
  if (link.expiresAt <= (deps.now ?? Date.now)()) {
    throw conflict('This verification link has expired. Ask for a new one.')
  }
  if (link.purpose === 'change') {
    if (!user || user.kind !== 'human') {
      throw notFound(INVALID_LINK)
    }
    await applyChange(deps, link, user.name)
    return done
  }
  if (!ownsAddress || !await deps.verifications.consume(link.id, (deps.now ?? Date.now)())) {
    throw conflict('This verification link can no longer be used. Ask for a new one.')
  }
  return { userId: link.userId }
}
