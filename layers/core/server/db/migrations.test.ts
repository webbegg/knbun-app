import { describe, expect, it, vi } from 'vitest'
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

describe('migration 0009 (name keys)', () => {
  async function seeded(labelNames: string[], projectNames = ['Ärger']) {
    const db = createDb(':memory:')
    await migrateDb(db, await migrationsBefore('0009_name_keys'))
    await db.run(sql`INSERT INTO workspaces (id, name, slug) VALUES ('w', 'Acme', 'acme'), ('w2', 'Other', 'other')`)
    for (const [i, name] of labelNames.entries()) {
      await db.run(sql`INSERT INTO labels (id, workspace_id, name, color) VALUES (${`l${i}`}, 'w', ${name}, '#000000')`)
    }
    await db.run(sql`INSERT INTO labels (id, workspace_id, name, color) VALUES ('other', 'w2', 'équipe', '#000000')`)
    for (const [i, name] of projectNames.entries()) {
      await db.run(sql`INSERT INTO projects (id, workspace_id, name, status) VALUES (${`p${i}`}, 'w', ${name}, 'planned')`)
    }
    return db
  }

  it('fills the key of existing labels and projects, then enforces it', async () => {
    const db = await seeded(['Équipe', 'Bug'])

    await migrateDb(db, migrations)

    expect(await db.all(sql`SELECT id, name_key AS key FROM labels ORDER BY id`)).toEqual([
      { id: 'l0', key: 'équipe' },
      { id: 'l1', key: 'bug' },
      { id: 'other', key: 'équipe' }
    ])
    expect(await db.all(sql`SELECT name_key AS key FROM projects`)).toEqual([{ key: 'ärger' }])
    await expect(db.run(sql`INSERT INTO labels (id, workspace_id, name, name_key, color) VALUES ('x', 'w', 'éQUIPE', 'équipe', '#000000')`))
      .rejects.toMatchObject({ cause: { message: expect.stringMatching(/UNIQUE constraint failed: labels.workspace_id, labels.name_key/) } })
  })

  it('still starts when existing names collide: fills the rest and warns about every group', async () => {
    const db = await seeded(['Équipe', 'équipe', 'Bug'], ['Ärger', 'ärger'])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await migrateDb(db, migrations)

    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]![0]).toContain('labels in workspace w: "Équipe", "équipe"')
    expect(warn.mock.calls[0]![0]).toContain('projects in workspace w: "Ärger", "ärger"')
    expect(await db.all(sql`SELECT id, name_key AS key FROM labels ORDER BY id`)).toEqual([
      { id: 'l0', key: null },
      { id: 'l1', key: null },
      { id: 'l2', key: 'bug' },
      { id: 'other', key: 'équipe' }
    ])

    // Once one is renamed, the next start fills the rest, quietly.
    warn.mockClear()
    await db.run(sql`UPDATE labels SET name = 'Équipe 2', name_key = 'équipe 2' WHERE id = 'l1'`)
    await db.run(sql`UPDATE projects SET name = 'Other' WHERE id = 'p1'`)
    await migrateDb(db, migrations)
    expect(warn).not.toHaveBeenCalled()
    expect(await db.all(sql`SELECT name_key AS key FROM labels WHERE id IN ('l0', 'l1') ORDER BY id`)).toEqual([{ key: 'équipe' }, { key: 'équipe 2' }])
    warn.mockRestore()
  })

  it('keeps refusing ASCII case duplicates for rows without a key, as older releases expect', async () => {
    const db = await seeded(['Bug'])
    await migrateDb(db, migrations)

    // What an older release (which doesn't know name_key) would insert.
    await expect(db.run(sql`INSERT INTO labels (id, workspace_id, name, color) VALUES ('x', 'w', 'BUG', '#000000')`))
      .rejects.toMatchObject({ cause: { message: expect.stringMatching(/UNIQUE constraint failed/) } })
  })
})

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
