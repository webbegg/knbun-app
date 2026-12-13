import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { Cause, Effect, Exit, ManagedRuntime } from 'effect'
import { migrateDb } from './client'
import type { Db as Database } from './client'
import { DatabaseUnavailable, Db } from './service'

const migrationsDir = fileURLToPath(new URL('./migrations', import.meta.url))

/** The database `Db` hands out, once migrated. */
const openClient = Effect.gen(function* () {
  const db = yield* Db
  return yield* db.client
})

/** A promise to open from outside, and one that says when code reached it. */
function gate() {
  let open = () => {}
  let reached = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  const entered = new Promise<void>((resolve) => {
    reached = resolve
  })
  return { open, entered, wait: () => (reached(), opened) }
}

/** Lets every fiber that is ready run (they are scheduled on later ticks). */
const settle = () => new Promise(resolve => setImmediate(resolve))

const closedClient = (database: Database | undefined) => (database as unknown as { $client: { closed: boolean } } | undefined)?.$client.closed

/** The defect a failed exit died with. */
const died = (exit: Exit.Exit<unknown>) => Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined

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
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate, retryAfterMs: 0 }))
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
    const first = gate()
    const migrate = async (database: Database, folder: string) => {
      attempts++
      if (attempts === 1) {
        await first.wait()
        throw new Error('database is locked')
      }
      await migrateDb(database, folder)
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate, retryAfterMs: 0 }))
    try {
      const waiting = [runtime.runPromiseExit(openClient), runtime.runPromiseExit(openClient), runtime.runPromiseExit(openClient)]
      await first.entered
      await settle()
      first.open()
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
    const runtime = ManagedRuntime.make(Db.layer({ url: `file:${join(root, 'data', 'knbun.db')}`, migrationsDir }, { retryAfterMs: 0 }))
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
    const running = gate()
    const opened: Database[] = []
    let migration: 'running' | 'done' | 'failed' = 'running'
    const migrate = async (database: Database, folder: string) => {
      opened.push(database)
      await running.wait()
      await migrateDb(database, folder).then(() => {
        migration = 'done'
      }, (error: unknown) => {
        migration = 'failed'
        throw error
      })
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate }))
    const first = runtime.runPromiseExit(openClient)
    await running.entered
    let disposed = false
    const disposing = runtime.dispose().then(() => {
      disposed = true
    })
    await settle()
    // Still waiting for the migration.
    expect(disposed).toBe(false)
    running.open()
    await disposing
    await first
    // Not closed under the running migration (that read as "migration failed").
    expect(migration).toBe('done')
    expect(opened).toHaveLength(1)
    expect(closedClient(opened[0])).toBe(true)
  })

  it('closes the client anyway once a hung migration outlasts the shutdown wait', async () => {
    const opened: Database[] = []
    const migrate = async (database: Database) => {
      opened.push(database)
      await new Promise(() => {})
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate, shutdownWaitMs: 10 }))
    void runtime.runPromiseExit(openClient)
    await settle()
    await runtime.dispose()
    expect(closedClient(opened[0])).toBe(true)
  })

  it('opens no client for a request still making the folder when it shuts down', async () => {
    const folder = gate()
    let migrated = 0
    const root = await mkdtemp(join(tmpdir(), 'knbun-db-'))
    const runtime = ManagedRuntime.make(Db.layer({ url: `file:${join(root, 'later', 'knbun.db')}`, migrationsDir }, {
      makeFolder: async (path) => {
        await folder.wait()
        await mkdir(path, { recursive: true })
      },
      migrate: async () => {
        migrated++
      }
    }))
    const request = runtime.runPromiseExit(openClient)
    await folder.entered
    const disposing = runtime.dispose()
    await settle()
    folder.open()
    await disposing
    const exit = await request
    expect(Exit.isFailure(exit)).toBe(true)
    expect(migrated).toBe(0)
  })

  it('answers unavailable without a new attempt while cooling down, doubling the wait after each failure', async () => {
    let now = 0
    let attempts = 0
    const migrate = async (database: Database, folder: string) => {
      attempts++
      if (attempts <= 2) {
        throw new Error('database is locked')
      }
      await migrateDb(database, folder)
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate, retryAfterMs: 1000, now: () => now }))
    try {
      expect(died(await runtime.runPromiseExit(openClient))).toBeInstanceOf(DatabaseUnavailable)
      now = 400
      expect(died(await runtime.runPromiseExit(openClient))).toMatchObject({ retryAfterSeconds: 0.6 })
      expect(attempts).toBe(1)
      now = 1000
      await runtime.runPromiseExit(openClient)
      expect(attempts).toBe(2)
      now = 2900
      expect(died(await runtime.runPromiseExit(openClient))).toMatchObject({ retryAfterSeconds: 0.1 })
      expect(attempts).toBe(2)
      now = 3000
      expect(await tables(await runtime.runPromise(openClient))).toEqual([{ name: 'issues' }])
      expect(attempts).toBe(3)
    } finally {
      await runtime.dispose()
    }
  })

  it('caps the cool-down at 30 seconds', async () => {
    let now = 0
    const migrate = async () => {
      throw new Error('database is locked')
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate, retryAfterMs: 1000, now: () => now }))
    try {
      let last: unknown
      for (let failure = 0; failure < 8; failure++) {
        last = died(await runtime.runPromiseExit(openClient))
        now += 60_000
      }
      expect(last).toMatchObject({ retryAfterSeconds: 30 })
    } finally {
      await runtime.dispose()
    }
  })

  it('stops a request waiting on a slow migration, without starting another', async () => {
    let attempts = 0
    const slow = gate()
    const migrate = async (database: Database, folder: string) => {
      attempts++
      await slow.wait()
      await migrateDb(database, folder)
    }
    const runtime = ManagedRuntime.make(Db.layer({ url: ':memory:', migrationsDir }, { migrate, waitMs: 10 }))
    try {
      expect(died(await runtime.runPromiseExit(openClient))).toBeInstanceOf(DatabaseUnavailable)
      expect(died(await runtime.runPromiseExit(openClient))).toBeInstanceOf(DatabaseUnavailable)
      expect(attempts).toBe(1)
      // Boot waits past waitMs on the same run.
      const booted = runtime.runPromise(Effect.gen(function* () {
        const db = yield* Db
        return yield* db.ready
      }))
      slow.open()
      expect(await tables(await booted)).toEqual([{ name: 'issues' }])
      expect(await tables(await runtime.runPromise(openClient))).toEqual([{ name: 'issues' }])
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
