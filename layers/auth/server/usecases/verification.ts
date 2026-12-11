import { conflict, notFound } from '#layers/core/shared/errors'
import { escapeHtml } from '#layers/core/server/mail/mailer'
import type { Mailer, MailMessage } from '#layers/core/server/mail/mailer'
import { EMAILS_PER_DAY, RESEND_COOLDOWN_MS, VERIFY_PREFIX, VERIFY_TTL_MS } from '../../shared/verification'
import type { EmailVerificationRepository, UserRepository } from '../domain/ports'
import { generateSecret, hashSecret, secretPattern } from './secrets'

export interface VerificationDeps {
  users: Pick<UserRepository, 'findById'>
  verifications: EmailVerificationRepository
  mailer: Mailer
  /** Origin the link points at, e.g. https://knbun.example.com. */
  appUrl: string
  now?: () => number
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

/** Mails the account a fresh verification link, unless it is already verified. */
export async function sendVerificationEmail(deps: VerificationDeps, userId: string): Promise<{ sent: boolean }> {
  const user = await deps.users.findById(userId)
  if (!user || user.kind !== 'human') {
    throw notFound('Account not found')
  }
  if (user.emailVerified) {
    return { sent: false }
  }
  const now = (deps.now ?? Date.now)()
  const token = generateSecret(VERIFY_PREFIX)
  const id = crypto.randomUUID()
  const created = await deps.verifications.create(
    { id, userId, email: user.email, tokenHash: await hashSecret(token), createdAt: now, expiresAt: now + VERIFY_TTL_MS },
    { cooldownMs: RESEND_COOLDOWN_MS, perDay: EMAILS_PER_DAY }
  )
  if (!created) {
    const { count } = await deps.verifications.recent(userId, now - DAY_MS)
    throw conflict(count >= EMAILS_PER_DAY
      ? 'We\'ve sent you several emails today. Check your spam folder, or try again tomorrow.'
      : 'We just sent you an email. Wait a minute before asking for another.')
  }
  try {
    await deps.mailer.send({ to: user.email, ...verificationEmail(user.name, `${deps.appUrl}/verify-email/${token}`) })
  } catch (error) {
    // Nothing went out, so don't let this link count against the cooldown.
    await deps.verifications.delete(id)
    throw error
  }
  return { sent: true }
}

/** Uses a verification link. Following a used link again is harmless. */
export async function verifyEmail(deps: VerificationDeps, token: string): Promise<{ userId: string }> {
  const link = VERIFY_PATTERN.test(token) ? await deps.verifications.findByHash(await hashSecret(token)) : undefined
  if (!link) {
    throw notFound(INVALID_LINK)
  }
  const user = await deps.users.findById(link.userId)
  const ownsAddress = user?.email === link.email
  if (link.usedAt !== null && ownsAddress && user.emailVerified) {
    return { userId: link.userId }
  }
  if (link.expiresAt <= (deps.now ?? Date.now)()) {
    throw conflict('This verification link has expired. Ask for a new one.')
  }
  if (!ownsAddress || !await deps.verifications.consume(link.id, (deps.now ?? Date.now)())) {
    throw conflict('This verification link can no longer be used. Ask for a new one.')
  }
  return { userId: link.userId }
}
