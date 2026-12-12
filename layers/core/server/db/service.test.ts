import { describe, expect, it } from 'vitest'
import { Effect, Exit } from 'effect'
import type { Db as Database } from './client'
import { Db } from './service'

describe('Db', () => {
  it('does not remember a failed migration: the next request tries again', async () => {
    const database = {} as Database
    let attempts = 0
    const ready = async () => {
      attempts += 1
      if (attempts === 1) {
        throw new Error('database is locked')
      }
    }
    const client = Effect.flatMap(Effect.service(Db), db => db.client).pipe(Effect.provide(Db.layerFrom(() => database, ready)))

    expect(Exit.isFailure(await Effect.runPromiseExit(client))).toBe(true)
    expect(await Effect.runPromise(client)).toBe(database)
    expect(attempts).toBe(2)
  })
})
