import { describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { Conflict, MailUnavailable, NotFound, RateLimited } from '#layers/core/shared/errors'
import { runUseCase } from './use-case-testing'

describe('runUseCase', () => {
  it('resolves with the use-case result', async () => {
    await expect(runUseCase(Effect.succeed(42))).resolves.toBe(42)
  })

  it('rejects a domain failure as the tagged error, with its HTTP code', async () => {
    const rejection = runUseCase(Effect.fail(new NotFound({ message: 'Workspace not found' })))
    await expect(rejection).rejects.toBeInstanceOf(NotFound)
    await expect(rejection).rejects.toMatchObject({ _tag: 'NotFound', code: 'not_found', message: 'Workspace not found' })
    await expect(runUseCase(Effect.fail(new Conflict({ message: 'Taken' })))).rejects.toMatchObject({ code: 'conflict' })
  })

  it('keeps the retry-after of a rate limit', async () => {
    await expect(runUseCase(Effect.fail(RateLimited.fromMs('Slow down', 1500)))).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 2 })
  })

  it('rejects a mail failure, which has no code, as it is', async () => {
    await expect(runUseCase(Effect.fail(new MailUnavailable()))).rejects.toBeInstanceOf(MailUnavailable)
  })

  it('rejects a defect of null or undefined as it is, without a TypeError', async () => {
    await expect(runUseCase(Effect.die(undefined))).rejects.toBeUndefined()
    await expect(runUseCase(Effect.die(null))).rejects.toBeNull()
  })

  it('rejects a defect with the thrown error', async () => {
    const boom = new Error('database is locked')
    await expect(runUseCase(Effect.die(boom))).rejects.toBe(boom)
  })
})
