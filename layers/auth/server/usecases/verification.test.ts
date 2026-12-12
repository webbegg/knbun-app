import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import type { MailMessage } from '#layers/core/server/mail/mailer'
import { EMAILS_PER_DAY, RESEND_COOLDOWN_MS, VERIFY_TTL_MS } from '../../shared/verification'
import { emailVerifications, users } from '../db/schema'
import { createUserRepository } from '../infrastructure/user-repository'
import { createEmailVerificationRepository } from '../infrastructure/email-verification-repository'
import { MailUnavailable } from '#layers/core/shared/errors'
import * as UseCases from './verification'
import { runAuth } from './testing'
import type { AuthTestDeps } from './testing'

const sendVerificationEmail = (deps: AuthTestDeps, userId: string) => runAuth(deps, UseCases.sendVerificationEmail(userId, deps.appUrl!))
const verifyEmail = (deps: AuthTestDeps, token: string) => runAuth(deps, UseCases.verifyEmail(token))

describe('email verification', () => {
  let db: Db
  let deps: AuthTestDeps
  let clock: number
  let sent: MailMessage[]

  const linkIn = (message: MailMessage) => /https:\/\/knbun\.test\/verify-email\/(\S+)/.exec(message.text)![1]!
  const isVerified = async (id: string) => (await createUserRepository(db).findById(id))!.emailVerified

  beforeEach(async () => {
    db = await createTestDb()
    clock = Date.UTC(2026, 11, 11)
    sent = []
    deps = {
      users: createUserRepository(db),
      verifications: createEmailVerificationRepository(db),
      mailer: { send: async (message) => { sent.push(message) } },
      appUrl: 'https://knbun.test',
      now: () => clock
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana <b>', passwordHash: 'x' },
      { id: 'old', email: 'old@example.com', name: 'Old', passwordHash: 'x', emailVerifiedAt: new Date(clock) },
      { id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: '', kind: 'agent' }
    ])
  })

  it('mails a link to the account address and stores only a hash of its secret', async () => {
    expect(await sendVerificationEmail(deps, 'ana')).toEqual({ sent: true })

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'ana@example.com', subject: 'Verify your email for knbun' })
    const token = linkIn(sent[0]!)
    expect(token).toMatch(/^knbun_ver_[\w-]{43}$/)
    expect(sent[0]!.html).toContain(`https://knbun.test/verify-email/${token}`)
    expect(sent[0]!.html).toContain('Ana &lt;b&gt;')
    expect(sent[0]!.html).not.toContain('Ana <b>')
    const [row] = await db.select().from(emailVerifications)
    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain(token.slice(10))
  })

  it('verifies the account when the link is used', async () => {
    await sendVerificationEmail(deps, 'ana')
    expect(await isVerified('ana')).toBe(false)

    expect(await verifyEmail(deps, linkIn(sent[0]!))).toEqual({ userId: 'ana' })

    expect(await isVerified('ana')).toBe(true)
  })

  it('treats following a used link again as done, for the account it verified', async () => {
    await sendVerificationEmail(deps, 'ana')
    const token = linkIn(sent[0]!)
    await verifyEmail(deps, token)

    await expect(verifyEmail(deps, token)).resolves.toEqual({ userId: 'ana' })
  })

  it('rejects unknown and malformed links alike', async () => {
    await expect(verifyEmail(deps, 'knbun_ver_' + 'a'.repeat(43))).rejects.toMatchObject({ code: 'not_found' })
    await expect(verifyEmail(deps, 'nonsense')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('rejects a link once it has expired', async () => {
    await sendVerificationEmail(deps, 'ana')
    clock += VERIFY_TTL_MS

    await expect(verifyEmail(deps, linkIn(sent[0]!))).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('expired') })
    expect(await isVerified('ana')).toBe(false)
  })

  it('does not verify an address the account no longer has', async () => {
    await sendVerificationEmail(deps, 'ana')
    await db.update(users).set({ email: 'new@example.com' }).where(eq(users.id, 'ana'))

    await expect(verifyEmail(deps, linkIn(sent[0]!))).rejects.toMatchObject({ code: 'conflict' })
    expect(await isVerified('ana')).toBe(false)
  })

  it('sends nothing to an account that is already verified', async () => {
    expect(await sendVerificationEmail(deps, 'old')).toEqual({ sent: false })
    expect(sent).toEqual([])
  })

  it('waits a minute between emails, and keeps earlier links working', async () => {
    await sendVerificationEmail(deps, 'ana')
    clock += RESEND_COOLDOWN_MS - 1
    await expect(sendVerificationEmail(deps, 'ana')).rejects.toMatchObject({ code: 'conflict' })

    clock += 1
    await sendVerificationEmail(deps, 'ana')
    expect(sent).toHaveLength(2)
    await expect(verifyEmail(deps, linkIn(sent[0]!))).resolves.toEqual({ userId: 'ana' })
  })

  it('sends one email when asked several times at once', async () => {
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => sendVerificationEmail(deps, 'ana')))

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(sent).toHaveLength(1)
  })

  it('stops after a few emails a day, so it can\'t be used to flood an inbox', async () => {
    for (let i = 0; i < EMAILS_PER_DAY; i++) {
      await sendVerificationEmail(deps, 'ana')
      clock += RESEND_COOLDOWN_MS
    }

    await expect(sendVerificationEmail(deps, 'ana')).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('tomorrow') })
    expect(sent).toHaveLength(EMAILS_PER_DAY)
  })

  it('lets the person retry at once when the email could not be sent', async () => {
    deps.mailer = { send: () => Promise.reject(new Error('provider down')) }
    // The provider's error is logged by the Mail service; the use-case fails with MailUnavailable (503 at the edge).
    await expect(sendVerificationEmail(deps, 'ana')).rejects.toBeInstanceOf(MailUnavailable)
    expect(await db.select().from(emailVerifications)).toEqual([])

    deps.mailer = {
      send: async (message) => {
        sent.push(message)
      }
    }
    await expect(sendVerificationEmail(deps, 'ana')).resolves.toEqual({ sent: true })
  })

  it('never mails agents or unknown accounts', async () => {
    await expect(sendVerificationEmail(deps, 'bot')).rejects.toMatchObject({ code: 'not_found' })
    await expect(sendVerificationEmail(deps, 'ghost')).rejects.toMatchObject({ code: 'not_found' })
    expect(sent).toEqual([])
  })
})
