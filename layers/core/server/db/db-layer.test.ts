import { describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { Cause, Effect, Exit, ManagedRuntime } from 'effect'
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

  it('fails every request that waited on a failed migration as a defect, then retries once', async () => {
    let attempts = 0
    let fail = () => {}
    const migrate = async (database: Database, folder: string) => {
      attempts++
      if (attempts === 1) {
        await new Promise<void>((_, reject) => {
          fail = () => reject(new Error('database is locked'))
        })
      }
      await migrateDb(database, folder)
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate }))
    try {
      const waiting = [runtime.runPromiseExit(openClient), runtime.runPromiseExit(openClient), runtime.runPromiseExit(openClient)]
      await new Promise(resolve => setTimeout(resolve, 20))
      fail()
      const exits = await Promise.all(waiting)
      expect(exits.every(exit => Exit.isFailure(exit) && Cause.hasDies(exit.cause))).toBe(true)
      expect(attempts).toBe(1)
      await Promise.all([runtime.runPromise(openClient), runtime.runPromise(openClient)])
      expect(attempts).toBe(2)
    } finally {
      await runtime.dispose()
    }
  })

  it('retries when the folder of a file: database could not be made', async () => {
    const root = await mkdtemp(join(tmpdir(), 'knbun-db-'))
    // A file where the folder should be: making it fails until the file is gone.
    await writeFile(join(root, 'data'), 'not a folder')
    const runtime = ManagedRuntime.make(Db.layer({ url: `file:${join(root, 'data', 'knbun.db')}`, migrationsDir }))
    try {
      const failed = await runtime.runPromiseExit(openClient)
      expect(Exit.isFailure(failed) && Cause.hasDies(failed.cause)).toBe(true)
      await rm(join(root, 'data'))
      expect(await tables(await runtime.runPromise(openClient))).toEqual([{ name: 'issues' }])
    } finally {
      await runtime.dispose()
    }
  })

  it('lets a migration in flight finish before it closes the client on shutdown', async () => {
    let release = () => {}
    const opened: Database[] = []
    let migration: 'running' | 'done' | 'failed' = 'running'
    const migrate = async (database: Database, folder: string) => {
      opened.push(database)
      await new Promise<void>((resolve) => {
        release = resolve
      })
      await migrateDb(database, folder).then(() => {
        migration = 'done'
      }, (error: unknown) => {
        migration = 'failed'
        throw error
      })
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate }))
    const first = runtime.runPromiseExit(openClient)
    await new Promise(resolve => setTimeout(resolve, 20))
    const disposed = runtime.dispose()
    release()
    await disposed
    await first
    // Not closed under the running migration (that read as "migration failed").
    expect(migration).toBe('done')
    expect(opened).toHaveLength(1)
    expect((opened[0] as unknown as { $client: { closed: boolean } }).$client.closed).toBe(true)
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
