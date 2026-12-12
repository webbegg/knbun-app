import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import type { MailMessage } from '#layers/core/server/mail/mailer'
import { TEST_APP_URL, callApi, makeTestApp, setSessionCookie } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'

// Parity with the old Nitro routes (layers/auth/server/api/auth/*): same paths, statuses and bodies.

let db: Db
let app: App
let sent: MailMessage[]
let mailFails: boolean

const linkIn = (message: MailMessage) => new RegExp(`${TEST_APP_URL}/verify-email/(\\S+)`).exec(message.text)![1]!
const sessionOf = async (cookie: string | undefined) => (await callApi(app, 'GET', '/api/auth/session', { cookie })).json()

beforeEach(async () => {
  db = await createTestDb()
  sent = []
  mailFails = false
  app = makeTestApp(db, {
    mailer: {
      send: async (message) => {
        if (mailFails) {
          throw new Error('provider down')
        }
        sent.push(message)
      }
    }
  })
})
afterEach(() => app.dispose())

async function signUp(email = 'ana@example.com', password = 'correct horse') {
  const response = await callApi(app, 'POST', '/api/auth/signup', { body: { email, name: 'Ana', password } })
  return { response, cookie: setSessionCookie(response)!, user: await response.json() }
}

/** A signup whose verification email fails, so no link holds the one-minute email cooldown. */
async function signUpWithoutLink(email = 'ana@example.com') {
  mailFails = true
  const result = await signUp(email)
  mailFails = false
  return result
}

describe('POST /api/auth/signup', () => {
  it('creates the account, signs it in and mails a verification link', async () => {
    const { response, cookie, user } = await signUp(' Ana@Example.COM ')

    expect(response.status).toBe(200)
    expect(user).toEqual({ id: expect.any(String), email: 'ana@example.com', name: 'Ana', emailVerified: false })
    expect(await sessionOf(cookie)).toEqual({ user })
    expect(sent).toEqual([expect.objectContaining({ to: 'ana@example.com', subject: 'Verify your email for knbun' })])
    expect(linkIn(sent[0]!)).toMatch(/^knbun_ver_/)
  })

  it('still signs up when the verification email cannot be sent', async () => {
    mailFails = true
    const { response, cookie } = await signUp()

    expect(response.status).toBe(200)
    expect(cookie).toBeDefined()
  })

  it('answers 409 to a taken email', async () => {
    await signUp()
    const { response, user: body } = await signUp()

    expect(response.status).toBe(409)
    expect(body).toMatchObject({ statusCode: 409, statusMessage: 'An account with this email already exists', data: { code: 'conflict' } })
  })

  it('answers 400 with the issues to an invalid body', async () => {
    const response = await callApi(app, 'POST', '/api/auth/signup', { body: { email: 'nope', name: '', password: 'short' } })

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues.map((issue: { path: string[] }) => issue.path[0]).sort()).toEqual(['email', 'name', 'password'])
  })
})

describe('POST /api/auth/login', () => {
  it('signs in with the right password and answers the user', async () => {
    const { user } = await signUp()
    const response = await callApi(app, 'POST', '/api/auth/login', { body: { email: 'ANA@example.com', password: 'correct horse' } })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(user)
    expect(await sessionOf(setSessionCookie(response))).toEqual({ user })
  })

  it('answers 401 with one message for a wrong password and an unknown email', async () => {
    await signUp()
    const wrong = await callApi(app, 'POST', '/api/auth/login', { body: { email: 'ana@example.com', password: 'nope' } })
    const unknown = await callApi(app, 'POST', '/api/auth/login', { body: { email: 'ghost@example.com', password: 'nope' } })

    for (const response of [wrong, unknown]) {
      expect(response.status).toBe(401)
      expect(await response.json()).toMatchObject({ statusMessage: 'Invalid email or password', data: { code: 'unauthorized' } })
      expect(setSessionCookie(response)).toBeUndefined()
    }
  })

  it('replaces the session of whoever was signed in', async () => {
    const ana = await signUp()
    const ben = await signUp('ben@example.com')
    const response = await callApi(app, 'POST', '/api/auth/login', { cookie: ben.cookie, body: { email: 'ana@example.com', password: 'correct horse' } })

    expect(await sessionOf(setSessionCookie(response))).toEqual({ user: ana.user })
  })
})

describe('POST /api/auth/verify-email', () => {
  it('verifies the account without a session, and signs nobody in', async () => {
    await signUp()
    const response = await callApi(app, 'POST', '/api/auth/verify-email', { body: { token: linkIn(sent[0]!) } })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ verified: true, signedIn: false })
    // h3 may set an empty session cookie when it reads none (as since T1): it holds no user.
    expect(await sessionOf(setSessionCookie(response))).toEqual({})
  })

  it('brings the session of the account it verified up to date', async () => {
    const { cookie, user } = await signUp()
    const response = await callApi(app, 'POST', '/api/auth/verify-email', { cookie, body: { token: linkIn(sent[0]!) } })

    expect(await response.json()).toEqual({ verified: true, signedIn: true })
    expect(await sessionOf(setSessionCookie(response))).toEqual({ user: { ...user, emailVerified: true } })
  })

  it('leaves another account\'s session alone', async () => {
    await signUp()
    const ben = await signUp('ben@example.com')
    const response = await callApi(app, 'POST', '/api/auth/verify-email', { cookie: ben.cookie, body: { token: linkIn(sent[0]!) } })

    expect(await response.json()).toEqual({ verified: true, signedIn: false })
    expect(setSessionCookie(response)).toBeUndefined()
  })

  it('answers the new address for a change link, and moves the session to it', async () => {
    const { cookie, user } = await signUpWithoutLink()
    await callApi(app, 'POST', '/api/auth/email-change', { cookie, body: { email: 'ana@new.example', password: 'correct horse' } })
    const response = await callApi(app, 'POST', '/api/auth/verify-email', { cookie, body: { token: linkIn(sent.at(-1)!) } })

    expect(await response.json()).toEqual({ verified: true, signedIn: true, email: 'ana@new.example' })
    expect(await sessionOf(setSessionCookie(response))).toEqual({ user: { ...user, email: 'ana@new.example', emailVerified: true } })
  })

  it('answers 404 to an unknown link', async () => {
    const response = await callApi(app, 'POST', '/api/auth/verify-email', { body: { token: 'knbun_ver_nope' } })

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ statusMessage: 'This verification link is not valid', data: { code: 'not_found' } })
  })
})

describe('POST /api/auth/verify-email/resend', () => {
  it('requires a session', async () => {
    const response = await callApi(app, 'POST', '/api/auth/verify-email/resend')
    expect(response.status).toBe(401)
  })

  it('mails a fresh link (the SPA posts no body)', async () => {
    const { cookie } = await signUpWithoutLink()
    const response = await callApi(app, 'POST', '/api/auth/verify-email/resend', { cookie })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: true })
    expect(sent).toEqual([expect.objectContaining({ to: 'ana@example.com', subject: 'Verify your email for knbun' })])
  })

  it('answers 409 within the cooldown', async () => {
    const { cookie } = await signUp()
    const response = await callApi(app, 'POST', '/api/auth/verify-email/resend', { cookie })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ statusMessage: 'We just sent you an email. Wait a minute before asking for another.', data: { code: 'conflict' } })
  })

  it('answers 503 when the email cannot be sent', async () => {
    mailFails = true
    const { cookie } = await signUp()
    const response = await callApi(app, 'POST', '/api/auth/verify-email/resend', { cookie })

    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body).toMatchObject({ statusCode: 503, statusMessage: 'We couldn\'t send the email. Try again in a minute.' })
    expect(body.data).toBeUndefined()
  })

  it('brings the session up to date when the account was verified meanwhile', async () => {
    const { cookie, user } = await signUp()
    await callApi(app, 'POST', '/api/auth/verify-email', { body: { token: linkIn(sent[0]!) } })
    const response = await callApi(app, 'POST', '/api/auth/verify-email/resend', { cookie })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: false })
    expect(await sessionOf(setSessionCookie(response))).toEqual({ user: { ...user, emailVerified: true } })
  })
})

describe('POST /api/auth/email-change', () => {
  it('requires a session, before looking at the body', async () => {
    const valid = await callApi(app, 'POST', '/api/auth/email-change', { body: { email: 'a@new.example', password: 'x' } })
    const form = await callApi(app, 'POST', '/api/auth/email-change', { body: 'email=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })

    expect(valid.status).toBe(401)
    expect(form.status).toBe(401)
  })

  it('mails a link to the new address', async () => {
    const { cookie } = await signUpWithoutLink()
    const response = await callApi(app, 'POST', '/api/auth/email-change', { cookie, body: { email: ' Ana@New.Example', password: 'correct horse' } })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: true })
    expect(sent.at(-1)).toMatchObject({ to: 'ana@new.example', subject: 'Confirm your new email for knbun' })
  })

  it('answers 403 to a wrong password', async () => {
    const { cookie } = await signUp()
    const response = await callApi(app, 'POST', '/api/auth/email-change', { cookie, body: { email: 'ana@new.example', password: 'nope' } })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ statusMessage: 'That password isn\'t right', data: { code: 'forbidden' } })
  })

  it('answers 503 when the link cannot be sent', async () => {
    const { cookie } = await signUpWithoutLink()
    mailFails = true
    const response = await callApi(app, 'POST', '/api/auth/email-change', { cookie, body: { email: 'ana@new.example', password: 'correct horse' } })

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ statusMessage: 'We couldn\'t send the email. Try again in a minute.' })
  })
})
