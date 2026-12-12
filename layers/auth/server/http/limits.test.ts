import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { Effect, Exit } from 'effect'
import { createTestDb } from '#layers/core/server/db/testing'
import { createRateLimiter } from '#layers/core/server/http/rate-limit'
import { RateLimiters } from '#layers/core/server/http/request-context'
import { callApi, makeTestApp, sessionCookie, setSessionCookie } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import { EMAIL_CHANGE_FAILURES, LOGIN_FAILURES_PER_ACCOUNT, LOGIN_FAILURES_PER_IP, SIGNUP_LIMIT, takeAttempt } from './limits'

// The rate limits of the old routes (layers/auth/server/utils/auth.ts), now through the HttpApi.

let app: App
let mailFails: boolean

beforeEach(async () => {
  mailFails = false
  app = makeTestApp(await createTestDb(), {
    mailer: {
      send: async () => {
        if (mailFails) {
          throw new Error('provider down')
        }
      }
    }
  })
})
afterEach(() => app.dispose())

const signUp = (email: string, remoteAddress = '198.51.100.7') =>
  callApi(app, 'POST', '/api/auth/signup', { body: { email, name: 'Ana', password: 'correct horse' }, remoteAddress })
const logIn = (email: string, password: string, options: { remoteAddress?: string, headers?: Record<string, string> } = {}) =>
  callApi(app, 'POST', '/api/auth/login', { body: { email, password }, ...options })

function expectLimited(response: Response) {
  expect(response.status).toBe(429)
  const retryAfter = Number(response.headers.get('retry-after'))
  expect(Number.isInteger(retryAfter) && retryAfter >= 1).toBe(true)
}

describe('login', () => {
  beforeEach(async () => {
    await signUp('ana@example.com')
  })

  it('limits wrong passwords per account and address', async () => {
    for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT.max; i++) {
      expect((await logIn('ana@example.com', 'wrong')).status).toBe(401)
    }
    const limited = await logIn('ana@example.com', 'correct horse')

    expectLimited(limited)
    expect(await limited.json()).toMatchObject({ statusMessage: 'Too many failed attempts. Wait a few minutes and try again.', data: { code: 'rate_limited' } })
    // Someone on another network can still sign in to the account.
    expect((await logIn('ana@example.com', 'correct horse', { remoteAddress: '192.0.2.50' })).status).toBe(200)
  })

  it('counts only wrong passwords: a success gives its attempt back', async () => {
    for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT.max - 1; i++) {
      await logIn('ana@example.com', 'wrong')
    }
    for (let i = 0; i < 3; i++) {
      expect((await logIn('ana@example.com', 'correct horse')).status).toBe(200)
    }
    expect((await logIn('ana@example.com', 'wrong')).status).toBe(401)
    expectLimited(await logIn('ana@example.com', 'wrong'))
  })

  it('does not count a request that fails validation', async () => {
    for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT.max + 1; i++) {
      expect((await logIn('ana@example.com', '')).status).toBe(400)
    }
    expect((await logIn('ana@example.com', 'correct horse')).status).toBe(200)
  })

  it('limits wrong passwords per address across accounts, each address on its own', async () => {
    for (let i = 0; i < LOGIN_FAILURES_PER_IP.max; i++) {
      expect((await logIn(`ghost${i}@example.com`, 'wrong')).status).toBe(401)
    }
    expectLimited(await logIn('ana@example.com', 'correct horse'))
    expect((await logIn('ana@example.com', 'correct horse', { remoteAddress: '192.0.2.50' })).status).toBe(200)
  }, 30_000) // 50+ password hashes; the 5s default is too tight when the whole suite runs in parallel

  it('ignores X-Forwarded-For without NUXT_TRUST_PROXY, so a spoofed one resets nothing', async () => {
    for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT.max; i++) {
      await logIn('ana@example.com', 'wrong', { headers: { 'x-forwarded-for': `10.0.0.${i}` } })
    }
    expectLimited(await logIn('ana@example.com', 'correct horse', { headers: { 'x-forwarded-for': '10.9.9.9' } }))
  })
})

describe('takeAttempt', () => {
  const run = <A, E>(effect: Effect.Effect<A, E, RateLimiters>) => Effect.runPromise(Effect.exit(effect.pipe(Effect.provide(RateLimiters.layerFresh()))))

  it('counts no limit when a later one refuses', async () => {
    const full = { max: 1, windowMs: 60_000 }
    const roomy = { max: 3, windowMs: 60_000 }
    const exits = await run(Effect.gen(function* () {
      yield* takeAttempt([['b', full, 'k']], 'Slow down')
      const refused = []
      for (let i = 0; i < 5; i++) {
        refused.push(yield* Effect.exit(takeAttempt([['a', roomy, 'k'], ['b', full, 'k']], 'Slow down')))
      }
      // 'a' was given back every time: its whole budget is left.
      const alone = []
      for (let i = 0; i < roomy.max + 1; i++) {
        alone.push(yield* Effect.exit(takeAttempt([['a', roomy, 'k']], 'Slow down')))
      }
      return { refused, alone }
    }))
    const { refused, alone } = Exit.isSuccess(exits) ? exits.value : { refused: [], alone: [] }

    expect(refused.map(Exit.isFailure)).toEqual([true, true, true, true, true])
    expect(alone.map(Exit.isSuccess)).toEqual([true, true, true, false])
  })
})

// A server error is not a refused attempt: whatever was counted must be given back.
describe('a server error mid-request', () => {
  let outstanding: Map<string, number>
  let broken: App
  beforeEach(async () => {
    outstanding = new Map()
    const db = await createTestDb()
    await db.run(sql`DROP TABLE users`)
    broken = makeTestApp(db, {
      rateLimiter: (name, options) => {
        const limiter = createRateLimiter(options)
        return {
          ...limiter,
          consume: (key) => {
            const result = limiter.consume(key)
            if (result.ok) outstanding.set(name, (outstanding.get(name) ?? 0) + 1)
            return result
          },
          release: (key) => {
            outstanding.set(name, (outstanding.get(name) ?? 0) - 1)
            limiter.release(key)
          }
        }
      }
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await broken.dispose()
  })

  it('gives a login attempt back', async () => {
    expect((await callApi(broken, 'POST', '/api/auth/login', { body: { email: 'ana@example.com', password: 'correct horse' } })).status).toBe(500)
    expect(outstanding.size).toBeGreaterThan(0)
    expect([...outstanding.values()].every(count => count === 0)).toBe(true)
  })

  it('gives an email-change attempt back', async () => {
    const cookie = await sessionCookie({ id: 'u1', email: 'ana@example.com', name: 'Ana', emailVerified: true })
    expect((await callApi(broken, 'POST', '/api/auth/email-change', { cookie, body: { email: 'ana@new.example', password: 'correct horse' } })).status).toBe(500)
    expect(outstanding.size).toBeGreaterThan(0)
    expect([...outstanding.values()].every(count => count === 0)).toBe(true)
  })
})

describe('signup', () => {
  it('limits sign-ups per address, failed ones too', async () => {
    await signUp('taken@example.com')
    for (let i = 1; i < SIGNUP_LIMIT.max; i++) {
      // Taken emails count: they probe which emails have accounts.
      expect((await signUp('taken@example.com')).status).toBe(409)
    }
    const limited = await signUp('new@example.com')

    expectLimited(limited)
    expect(await limited.json()).toMatchObject({ statusMessage: 'Too many sign-ups from your network. Try again later.' })
    expect((await signUp('new@example.com', '192.0.2.50')).status).toBe(200)
  })
})

describe('email change', () => {
  let cookie: string
  beforeEach(async () => {
    // No verification link, so the one-minute email cooldown doesn't refuse the change.
    mailFails = true
    cookie = setSessionCookie(await signUp('ana@example.com'))!
    mailFails = false
  })
  const change = (email: string, password: string) =>
    callApi(app, 'POST', '/api/auth/email-change', { cookie, body: { email, password } })

  it('limits refusals per account (wrong password, taken address)', async () => {
    await signUp('ben@example.com', '192.0.2.60')
    for (let i = 0; i < EMAIL_CHANGE_FAILURES.max; i++) {
      expect((await change(i % 2 ? 'ben@example.com' : 'ana@new.example', i % 2 ? 'correct horse' : 'wrong')).status).toBe(i % 2 ? 409 : 403)
    }
    const limited = await change('ana@new.example', 'correct horse')

    expectLimited(limited)
    expect(await limited.json()).toMatchObject({ statusMessage: 'Too many attempts. Wait a few minutes and try again.' })
  })

  it('gives the attempt back when the link is sent, or the mail provider fails', async () => {
    for (let i = 0; i < EMAIL_CHANGE_FAILURES.max - 1; i++) {
      await change('ana@new.example', 'wrong')
    }
    mailFails = true
    expect((await change('ana@new.example', 'correct horse')).status).toBe(503)
    mailFails = false
    expect((await change('ana@new.example', 'correct horse')).status).toBe(200)
    expect((await change('ana@new.example', 'wrong')).status).toBe(403)
    expectLimited(await change('ana@new.example', 'wrong'))
  })
})
