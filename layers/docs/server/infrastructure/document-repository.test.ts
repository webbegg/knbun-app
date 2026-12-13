import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaces } from '#layers/workspace/server/db/schema'
import { createDocumentRepository } from './document-repository'

describe('document repository: guarded update', () => {
  let db: Db

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values({ id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
    await db.insert(workspaces).values({ id: 'w', name: 'Acme', slug: 'acme' })
    await createDocumentRepository(db).create({
      id: 'd', workspaceId: 'w', projectId: null, parentId: null, kind: 'note', title: 'Plan', body: 'orig', authorId: 'ana', at: 1000
    }, 10)
  })

  it('writes no revision when the document is no longer at the version it was read at', async () => {
    const repository = createDocumentRepository(db)
    // Someone outside the lock moved it on to the version the update would produce.
    await db.run(sql`UPDATE documents SET version = 2 WHERE id = 'd'`)

    const applied = await repository.update('d', 1, { body: 'mine', authorId: 'ana', at: 2000 }, { type: 'insert', id: 'r2', title: 'Plan', body: 'mine' })

    expect(applied).toBe(false)
    expect(await db.all(sql`SELECT body FROM document_revisions WHERE document_id = 'd' ORDER BY created_at`)).toEqual([{ body: 'orig' }])
    expect(await db.all(sql`SELECT body, version FROM documents`)).toEqual([{ body: 'orig', version: 2 }])
  })

  it('writes the revision with the update when the version matches', async () => {
    const applied = await createDocumentRepository(db).update('d', 1, { body: 'mine', authorId: 'ana', at: 2000 }, { type: 'insert', id: 'r2', title: 'Plan', body: 'mine' })

    expect(applied).toBe(true)
    expect(await db.all(sql`SELECT body FROM document_revisions WHERE document_id = 'd' ORDER BY created_at`)).toEqual([{ body: 'orig' }, { body: 'mine' }])
  })
})
