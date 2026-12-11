import { describe, expect, it } from 'vitest'
import { mkdtemp, readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { createDb, migrateDb } from './client'

const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

/** A copy of the migrations up to (not including) `tag`, so data can be seeded before it runs. */
async function migrationsBefore(tag: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'knbun-mig-'))
  await mkdir(join(dir, 'meta'))
  const journal = JSON.parse(await readFile(join(migrations, 'meta/_journal.json'), 'utf8'))
  const index = journal.entries.findIndex((e: { tag: string }) => e.tag === tag)
  journal.entries = journal.entries.slice(0, index)
  await writeFile(join(dir, 'meta/_journal.json'), JSON.stringify(journal))
  for (const file of await readdir(migrations)) {
    if (file.endsWith('.sql')) {
      await writeFile(join(dir, file), await readFile(join(migrations, file)))
    }
  }
  return dir
}

describe('migration 0006 (email verification)', () => {
  it('counts existing people as verified, except agents and anyone a pending invite is waiting for', async () => {
    const db = createDb(':memory:')
    await migrateDb(db, await migrationsBefore('0006_email_verification'))
    const now = Date.now()
    await db.run(sql`INSERT INTO users (id, email, name, password_hash, kind) VALUES
      ('ana', 'ana@example.com', 'Ana', 'x', 'human'),
      ('eve', 'eve@example.com', 'Eve', 'x', 'human'),
      ('old', 'old@example.com', 'Old', 'x', 'human'),
      ('bot', 'bot@agents.knbun.invalid', 'Bot', '', 'agent')`)
    await db.run(sql`INSERT INTO workspaces (id, name, slug) VALUES ('w', 'Acme', 'acme')`)
    // Eve has a pending invite: whoever holds that link could be the one who made her account.
    await db.run(sql`INSERT INTO workspace_invites (id, workspace_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES
      ('i1', 'w', 'eve@example.com', 'member', 'h1', 'ana', ${now}, ${now + 86_400_000}),
      ('i2', 'w', 'old@example.com', 'member', 'h2', 'ana', ${now - 2 * 86_400_000}, ${now - 86_400_000})`)

    await migrateDb(db, migrations)

    const rows = await db.all<{ id: string, verified: number }>(sql`SELECT id, email_verified_at IS NOT NULL AS verified FROM users ORDER BY id`)
    expect(rows).toEqual([
      { id: 'ana', verified: 1 },
      { id: 'bot', verified: 0 },
      { id: 'eve', verified: 0 },
      { id: 'old', verified: 1 }
    ])
  })
})
