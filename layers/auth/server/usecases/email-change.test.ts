import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import type { MailMessage } from '#layers/core/server/mail/mailer'
import { RESEND_COOLDOWN_MS, VERIFY_TTL_MS } from '../../shared/verification'
import { emailVerifications, users } from '../db/schema'
import { createUserRepository } from '../infrastructure/user-repository'
import { createEmailVerificationRepository } from '../infrastructure/email-verification-repository'
import { MailUnavailable } from '#layers/core/shared/errors'
import * as UseCases from './verification'
import { runAuth } from './testing'
import type { AuthTestDeps } from './testing'

const requestEmailChange = (deps: AuthTestDeps, userId: string, input: { email: string, password: string }) =>
  runAuth(deps, UseCases.requestEmailChange(userId, input, deps.appUrl!))
const sendVerificationEmail = (deps: AuthTestDeps, userId: string) => runAuth(deps, UseCases.sendVerificationEmail(userId, deps.appUrl!))
const verifyEmail = (deps: AuthTestDeps, token: string) => runAuth(deps, UseCases.verifyEmail(token))

describe('changing the email address', () => {
  let db: Db
  let deps: AuthTestDeps
  let clock: number
  let sent: MailMessage[]

  const linkIn = (message: MailMessage) => /https:\/\/knbun\.test\/verify-email\/(\S+)/.exec(message.text)![1]!
  const account = async (id: string) => (await createUserRepository(db).findById(id))!
  const request = (email: string, password = 'right', userId = 'ana') => requestEmailChange(deps, userId, { email, password })

  beforeEach(async () => {
    db = await createTestDb()
    clock = Date.UTC(2026, 11, 12)
    sent = []
    deps = {
      users: createUserRepository(db),
      verifications: createEmailVerificationRepository(db),
      mailer: { send: async (message) => { sent.push(message) } },
      hasher: { verify: async (hash, plain) => hash === 'pw' && plain === 'right' },
      appUrl: 'https://knbun.test',
      now: () => clock
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana <b>', passwordHash: 'pw', emailVerifiedAt: new Date(clock) },
      { id: 'ben', email: 'ben@example.com', name: 'Ben', passwordHash: 'pw' },
      { id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: '', kind: 'agent' }
    ])
  })

  it('mails a link to the new address and changes nothing until it is used', async () => {
    expect(await request('ana@new.example')).toEqual({ sent: true })

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'ana@new.example', subject: 'Confirm your new email for knbun' })
    expect(linkIn(sent[0]!)).toMatch(/^knbun_ver_[\w-]{43}$/)
    expect(sent[0]!.html).toContain('Ana &lt;b&gt;')
    expect(await account('ana')).toMatchObject({ email: 'ana@example.com', emailVerified: true })
  })

  it('changes the address, verified, when the link is used, and tells the old address', async () => {
    await request('ana@new.example')

    expect(await verifyEmail(deps, linkIn(sent[0]!))).toEqual({ userId: 'ana', email: 'ana@new.example' })

    expect(await account('ana')).toMatchObject({ email: 'ana@new.example', emailVerified: true })
    expect(sent).toHaveLength(2)
    expect(sent[1]).toMatchObject({ to: 'ana@example.com', subject: 'Your knbun email was changed' })
    expect(sent[1]!.text).toContain('ana@new.example')
  })

  it('verifies an account that had not verified its old address', async () => {
    await request('ben@new.example', 'right', 'ben')
    await verifyEmail(deps, linkIn(sent[0]!))

    expect(await account('ben')).toMatchObject({ email: 'ben@new.example', emailVerified: true })
  })

  it('treats following a used link again as done', async () => {
    await request('ana@new.example')
    const token = linkIn(sent[0]!)
    await verifyEmail(deps, token)

    await expect(verifyEmail(deps, token)).resolves.toEqual({ userId: 'ana', email: 'ana@new.example' })
    expect(sent).toHaveLength(2)
  })

  it('needs the account password', async () => {
    await expect(request('ana@new.example', 'wrong')).rejects.toMatchObject({ code: 'forbidden' })
    expect(sent).toEqual([])
  })

  it('refuses the current address and one another account has', async () => {
    await expect(request('ana@example.com')).rejects.toMatchObject({ code: 'invalid' })
    await expect(request('ben@example.com')).rejects.toMatchObject({ code: 'conflict' })
    expect(sent).toEqual([])
  })

  it('never changes agents or unknown accounts', async () => {
    await expect(request('x@example.com', 'right', 'bot')).rejects.toMatchObject({ code: 'not_found' })
    await expect(request('x@example.com', 'right', 'ghost')).rejects.toMatchObject({ code: 'not_found' })
    expect(sent).toEqual([])
  })

  it('rejects the link once it has expired', async () => {
    await request('ana@new.example')
    clock += VERIFY_TTL_MS

    await expect(verifyEmail(deps, linkIn(sent[0]!))).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('expired') })
    expect((await account('ana')).email).toBe('ana@example.com')
  })

  it('refuses the change if another account took the address meanwhile', async () => {
    await request('ana@new.example')
    await db.update(users).set({ email: 'ana@new.example' }).where(eq(users.id, 'ben'))

    await expect(verifyEmail(deps, linkIn(sent[0]!))).rejects.toMatchObject({ code: 'conflict' })
    expect((await account('ana')).email).toBe('ana@example.com')
  })

  it('only honours the latest request', async () => {
    await request('first@example.com')
    clock += RESEND_COOLDOWN_MS
    await request('second@example.com')

    await expect(verifyEmail(deps, linkIn(sent[0]!))).rejects.toMatchObject({ code: 'conflict' })
    await verifyEmail(deps, linkIn(sent[1]!))
    expect((await account('ana')).email).toBe('second@example.com')
  })

  it('does not let an older link move the account back after a change', async () => {
    await request('ben@new.example', 'right', 'ben')
    const change = linkIn(sent[0]!)
    clock += RESEND_COOLDOWN_MS
    // A plain verification link for the old address, still unused.
    await sendVerificationEmail(deps, 'ben')
    const verify = linkIn(sent[1]!)
    await db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, 'ben'))

    await verifyEmail(deps, change)
    await expect(verifyEmail(deps, verify)).rejects.toMatchObject({ code: 'conflict' })
    expect(await account('ben')).toMatchObject({ email: 'ben@new.example', emailVerified: true })
  })

  it('applies a link once when it is used several times at once', async () => {
    await request('ana@new.example')
    const token = linkIn(sent[0]!)

    await Promise.allSettled([1, 2, 3].map(() => verifyEmail(deps, token)))

    expect(sent.filter(m => m.subject === 'Your knbun email was changed')).toHaveLength(1)
  })

  it('keeps the change when the notice to the old address can\'t be sent', async () => {
    await request('ana@new.example')
    const token = linkIn(sent[0]!)
    deps.mailer = { send: () => Promise.reject(new Error('provider down')) }

    await expect(verifyEmail(deps, token)).resolves.toEqual({ userId: 'ana', email: 'ana@new.example' })
    expect((await account('ana')).email).toBe('ana@new.example')
  })

  it('lets the person retry at once when the link could not be sent', async () => {
    deps.mailer = { send: () => Promise.reject(new Error('provider down')) }
    await expect(request('ana@new.example')).rejects.toBeInstanceOf(MailUnavailable)
    expect(await db.select().from(emailVerifications)).toEqual([])
  })

  it('never moves an agent, even given a change link for one', async () => {
    await db.insert(emailVerifications).values({
      id: 'forged', userId: 'bot', purpose: 'change', email: 'bot@new.example', tokenHash: 'h'.repeat(64),
      createdAt: new Date(clock), expiresAt: new Date(clock + VERIFY_TTL_MS)
    })

    expect(await deps.verifications!.applyChange('forged', clock)).toBe(false)
    expect((await account('bot')).email).toBe('bot@agents.knbun.invalid')
  })

  it('shares the email limits with verification links', async () => {
    await request('ana@new.example')
    await expect(request('ana@other.example')).rejects.toMatchObject({ code: 'conflict' })
    expect(sent).toHaveLength(1)
  })
})
