import { describe, expect, it } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { Effect, ManagedRuntime } from 'effect'
import { migrateDb } from './client'
import type { Db as Database } from './client'
import { Db } from './service'

const migrationsDir = fileURLToPath(new URL('./migrations', import.meta.url))

/** The database `Db` hands out, once migrated. */
const openClient = Effect.gen(function* () {
  const db = yield* Db
  return yield* db.client
})

const tables = (database: Database) =>
  database.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and name = 'issues'`)

describe('Db.layer', () => {
  it('opens the database once migrations have run', async () => {
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }))
    try {
      const database = await runtime.runPromise(openClient)
      expect(await tables(database)).toEqual([{ name: 'issues' }])
    } finally {
      await runtime.dispose()
    }
  })

  it('does not remember a failed migration: a later request tries again and succeeds', async () => {
    let attempts = 0
    const migrate = async (database: Database, folder: string) => {
      attempts++
      if (attempts === 1) {
        throw new Error('disk full')
      }
      await migrateDb(database, folder)
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate }))
    try {
      const client = openClient
      expect((await runtime.runPromiseExit(client))._tag).toBe('Failure')
      const database = await runtime.runPromise(client)
      expect(await tables(database)).toEqual([{ name: 'issues' }])
      // Migrated once: later requests reuse it.
      await runtime.runPromise(client)
      expect(attempts).toBe(2)
    } finally {
      await runtime.dispose()
    }
  })

  it('runs one migration for requests that arrive together', async () => {
    let attempts = 0
    const migrate = async (database: Database, folder: string) => {
      attempts++
      await migrateDb(database, folder)
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate }))
    try {
      const client = openClient
      await Promise.all([runtime.runPromise(client), runtime.runPromise(client), runtime.runPromise(client)])
      expect(attempts).toBe(1)
    } finally {
      await runtime.dispose()
    }
  })

  it('creates the folder of a file: database that does not exist yet', async () => {
    const folder = join(await mkdtemp(join(tmpdir(), 'knbun-db-')), 'nested', 'deeper')
    const runtime = ManagedRuntime.make(Db.layer({ url: `file:${join(folder, 'knbun.db')}`, migrationsDir }))
    try {
      const database = await runtime.runPromise(openClient)
      expect(await tables(database)).toEqual([{ name: 'issues' }])
    } finally {
      await runtime.dispose()
    }
  })
})
