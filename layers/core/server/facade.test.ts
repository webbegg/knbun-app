import { describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { Conflict, DomainError, MailUnavailable, NotFound, RateLimited } from '#layers/core/shared/errors'
import { runFacade } from './facade'

describe('runFacade', () => {
  it('resolves with the use-case result', async () => {
    await expect(runFacade(Effect.succeed(42))).resolves.toBe(42)
  })

  it('rejects a domain failure as the DomainError Promise callers know', async () => {
    const rejection = runFacade(Effect.fail(new NotFound({ message: 'Workspace not found' })))
    await expect(rejection).rejects.toBeInstanceOf(DomainError)
    await expect(rejection).rejects.toMatchObject({ code: 'not_found', message: 'Workspace not found' })
    await expect(runFacade(Effect.fail(new Conflict({ message: 'Taken' })))).rejects.toMatchObject({ code: 'conflict' })
  })

  it('keeps the retry-after of a rate limit', async () => {
    await expect(runFacade(Effect.fail(RateLimited.fromMs('Slow down', 1500)))).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 2 })
  })

  it('leaves a failure with no DomainError code as it is', async () => {
    await expect(runFacade(Effect.fail(new MailUnavailable()))).rejects.toBeInstanceOf(MailUnavailable)
  })

  it('rejects a defect with the thrown error', async () => {
    const boom = new Error('database is locked')
    await expect(runFacade(Effect.die(boom))).rejects.toBe(boom)
  })
})
