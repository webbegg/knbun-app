import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, migrateDb } from '#layers/core/server/db/client'
import { plainTextOf } from '../../shared/card'
import type { Card } from '../../shared/card'

// Phase 2 S3, D5: 0027's backfill gives cards written before it the search text a save would.

const migrations = fileURLToPath(new URL('../../../core/server/db/migrations', import.meta.url))
let dir: string | undefined

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
const contents: Record<string, unknown> = {
  board: { title: 'Lemur', icon: null },
  note: { doc, markdown: 'Hello **zebra**', text: 'Hello zebra' },
  column: { title: 'Ocelot', collapsed: false },
  // Many items, one empty, so the joined order is pinned (review R3-003).
  todo: { title: 'Chores', items: [{ id: 'a', text: 'feed', done: false }, { id: 'b', text: '', done: true }, ...Array.from({ length: 14 }, (_, i) => ({ id: `i${i}`, text: `step ${14 - i}`, done: false }))] },
  todoNoTitle: { title: '', items: [{ id: 'a', text: 'only item', done: false }] },
  line: { from: { _tag: 'point', x: 0, y: 0 }, to: { _tag: 'point', x: 1, y: 0 }, bend: 0, arrowStart: false, arrowEnd: true, dashed: false, label: 'gnu' }
}

describe('migration 0027 (S3)', () => {
  it('backfills search_text with plainTextOf for every phase-1 card type', async () => {
    dir = await mkdtemp(join(tmpdir(), 'knbun-0027-'))
    await cp(migrations, dir, { recursive: true })
    const journalPath = join(dir, 'meta', '_journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: Array<{ tag: string }> }
    const upTo = journal.entries.findIndex(e => e.tag === '0026_boards')
    await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, upTo + 1) }))

    const db = createDb(':memory:')
    await migrateDb(db, dir)
    await db.run(sql`INSERT INTO users (id, email, name, password_hash) VALUES ('ana', 'ana@example.com', 'Ana', 'x')`)
    await db.run(sql`INSERT INTO workspaces (id, name, slug) VALUES ('w', 'Acme', 'acme')`)
    const ids = Object.keys(contents)
    for (const [i, type] of ids.entries()) {
      await db.run(sql`INSERT INTO board_cards (id, workspace_id, board_id, type, x, y, w, h, z, content, rev, created_at, updated_at)
        VALUES (${type}, 'w', ${i === 0 ? null : 'board'}, ${type === 'todoNoTitle' ? 'todo' : type}, 0, 0, 1, 1, 0, ${JSON.stringify(contents[type])}, 1, 1, 1)`)
    }

    await migrateDb(db, migrations)

    const rows = await db.all<{ id: string, type: string, content: string, search_text: string }>(sql`SELECT id, type, content, search_text FROM board_cards`)
    expect(rows).toHaveLength(ids.length)
    for (const row of rows) {
      const card = { type: row.type, content: JSON.parse(row.content) } as Card
      expect({ type: row.type, text: row.search_text }).toEqual({ type: row.type, text: plainTextOf(card) })
    }
  })
})
