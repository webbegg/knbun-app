import { Cause, Effect, Exit, Layer } from 'effect'
import { describe, expect, it } from 'vitest'
import { Conflict } from '#layers/core/shared/errors'
import { AGENT_REFUSALS } from '../../shared/agent-settings'
import { AgentConfig } from '../domain/ports'
import { AGENT_SECRET_MIN, isUsableSecret, open, seal } from '../agent/secret-box'
import { runtimeEnv } from '../agent/runtime'
import { makeSlots } from '../agent/slots'
import { defaultAgentSettings, resolveApiKey } from './agent-settings'

const SECRET = 's'.repeat(AGENT_SECRET_MIN)
const OTHER_SECRET = 't'.repeat(AGENT_SECRET_MIN)
const KEY = 'sk-ant-api03-abcdefghijklmnop-wxyz'

describe('secret box (AES-256-GCM, HKDF per workspace)', () => {
  it('round-trips, with a fresh IV each time and no plaintext in the sealed value', () => {
    const a = seal(SECRET, 'w1', KEY)
    const b = seal(SECRET, 'w1', KEY)
    expect(a).not.toBe(b)
    expect(a).not.toContain(KEY)
    expect(a).not.toContain('wxyz')
    expect(open(SECRET, 'w1', a)).toBe(KEY)
    expect(open(SECRET, 'w1', b)).toBe(KEY)
  })

  it('refuses a tampered value, a truncated tag, another secret and another workspace', () => {
    const sealed = seal(SECRET, 'w1', KEY)
    const [version, iv, tag, ciphertext] = sealed.split('.') as [string, string, string, string]
    const flipped = Buffer.from(ciphertext, 'base64url')
    flipped[0] = flipped[0]! ^ 1
    expect(open(SECRET, 'w1', [version, iv, tag, flipped.toString('base64url')].join('.'))).toBeUndefined()
    expect(open(SECRET, 'w1', [version, iv, Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url'), ciphertext].join('.'))).toBeUndefined()
    expect(open(OTHER_SECRET, 'w1', sealed)).toBeUndefined()
    expect(open(SECRET, 'w2', sealed)).toBeUndefined()
    expect(open(SECRET, 'w1', 'garbage')).toBeUndefined()
    expect(open(SECRET, 'w1', `${sealed}.x`)).toBeUndefined()
  })

  it('needs a secret of at least 32 characters', () => {
    expect(isUsableSecret('')).toBe(false)
    expect(isUsableSecret('x'.repeat(AGENT_SECRET_MIN - 1))).toBe(false)
    expect(isUsableSecret(SECRET)).toBe(true)
  })
})

describe('resolveApiKey', () => {
  const run = (secret: string, record: ReturnType<typeof defaultAgentSettings>) =>
    Effect.runPromiseExit(resolveApiKey(record).pipe(Effect.provide(Layer.succeed(AgentConfig, AgentConfig.of({ secret, env: {}, sessionsDir: '/tmp/unused', minuteMs: 60_000 })))))
  const refusal = (exit: Exit.Exit<unknown, unknown>) => {
    expect(Exit.isFailure(exit)).toBe(true)
    const error = Cause.squash((exit as Exit.Failure<unknown, unknown>).cause)
    expect(error).toBeInstanceOf(Conflict)
    return (error as Conflict).reason
  }

  it('uses no key in subscription mode, even with one stored', async () => {
    const record = { ...defaultAgentSettings('w1'), apiKeyCiphertext: seal(SECRET, 'w1', KEY) }
    expect(await run('', record)).toEqual(Exit.succeed(undefined))
  })

  it('decrypts the key in apiKey mode', async () => {
    const record = { ...defaultAgentSettings('w1'), auth: 'apiKey' as const, apiKeyCiphertext: seal(SECRET, 'w1', KEY) }
    expect(await run(SECRET, record)).toEqual(Exit.succeed(KEY))
  })

  it('answers AgentSecretMissing without the secret, and AgentNotConfigured for a missing or undecryptable key', async () => {
    const record = { ...defaultAgentSettings('w1'), auth: 'apiKey' as const, apiKeyCiphertext: seal(SECRET, 'w1', KEY) }
    expect(refusal(await run('', record))).toBe(AGENT_REFUSALS.secretMissing)
    expect(refusal(await run(OTHER_SECRET, record))).toBe(AGENT_REFUSALS.notConfigured)
    expect(refusal(await run(SECRET, { ...record, apiKeyCiphertext: null }))).toBe(AGENT_REFUSALS.notConfigured)
  })
})

describe('runtimeEnv', () => {
  const source = { PATH: '/bin', HOME: '/h', LANG: 'C', TMPDIR: '/t', ANTHROPIC_API_KEY: 'stray', NUXT_AGENT_SECRET: SECRET, NUXT_SESSION_PASSWORD: 'p' }

  it('passes only PATH, HOME, LANG and TMPDIR in subscription mode (never a stray key)', () => {
    expect(runtimeEnv(undefined, source)).toEqual({ PATH: '/bin', HOME: '/h', LANG: 'C', TMPDIR: '/t' })
  })

  it('adds only the decrypted key in apiKey mode', () => {
    expect(runtimeEnv(KEY, source)).toEqual({ PATH: '/bin', HOME: '/h', LANG: 'C', TMPDIR: '/t', ANTHROPIC_API_KEY: KEY })
  })
})

describe('AgentSlots', () => {
  it('caps the process and each workspace, and a release is given back once', () => {
    const slots = makeSlots(3)
    const a = slots.take('w1', 2)!
    const b = slots.take('w1', 2)!
    expect(slots.take('w1', 2)).toBeUndefined()
    const c = slots.take('w2', 2)!
    expect(slots.takeProcess()).toBeUndefined()
    a()
    a()
    expect(slots.take('w1', 2)).toBeDefined()
    expect(slots.takeProcess()).toBeUndefined()
    b()
    c()
    expect(slots.takeProcess()).toBeDefined()
  })
})
