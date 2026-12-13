import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { DOC_COMMENT_MAX } from '../../shared/domain'
import { createDocumentRepository } from '../infrastructure/document-repository'
import { createDocCommentRepository } from '../infrastructure/comment-repository'
import { addDocComment, createDoc, deleteDoc, deleteDocComment, editDocComment, listDocComments } from './testing'
import type { DocDeps } from './testing'

describe('document comments (S4)', () => {
  let db: Db
  let deps: DocDeps
  let now: number
  let docId: string

  beforeEach(async () => {
    db = await createTestDb()
    now = Date.UTC(2026, 11, 13, 9)
    deps = {
      docs: createDocumentRepository(db),
      comments: createDocCommentRepository(db),
      projects: createProjectRepository(db),
      workspaces: createWorkspaceRepository(db),
      now: () => now
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: 'mia', role: 'member' })
    docId = (await createDoc(deps, 'ana', 'acme', { title: 'Plan', kind: 'spec' })).id
  })

  it('lists comments oldest first, with their authors', async () => {
    const first = await addDocComment(deps, 'mia', 'acme', docId, { body: '  First  ' })
    now += 1000
    await addDocComment(deps, 'ana', 'acme', docId, { body: 'Second' })

    expect(first).toEqual({ id: expect.any(String), documentId: docId, author: { id: 'mia', name: 'Mia', kind: 'human' }, body: 'First', createdAt: now - 1000, editedAt: null })
    expect((await listDocComments(deps, 'mia', 'acme', docId)).map(comment => [comment.author?.id, comment.body])).toEqual([['mia', 'First'], ['ana', 'Second']])
  })

  it('lets authors edit and delete their own comments only', async () => {
    const comment = await addDocComment(deps, 'mia', 'acme', docId, { body: 'Mine' })
    now += 5000

    await expect(editDocComment(deps, 'ana', 'acme', docId, comment.id, { body: 'Hijacked' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(deleteDocComment(deps, 'ana', 'acme', docId, comment.id)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await editDocComment(deps, 'mia', 'acme', docId, comment.id, { body: 'Edited' })).toMatchObject({ body: 'Edited', editedAt: now })
    await deleteDocComment(deps, 'mia', 'acme', docId, comment.id)
    expect(await listDocComments(deps, 'mia', 'acme', docId)).toEqual([])
    await expect(deleteDocComment(deps, 'mia', 'acme', docId, comment.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('limits the body to 1–10 000 characters', async () => {
    await expect(addDocComment(deps, 'mia', 'acme', docId, { body: '   ' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(addDocComment(deps, 'mia', 'acme', docId, { body: 'x'.repeat(DOC_COMMENT_MAX + 1) })).rejects.toMatchObject({ code: 'invalid' })
    await expect(addDocComment(deps, 'mia', 'acme', docId, { body: 'x'.repeat(DOC_COMMENT_MAX) })).resolves.toBeDefined()
  })

  it('hides comments from non-members and keeps them to their document', async () => {
    const comment = await addDocComment(deps, 'mia', 'acme', docId, { body: 'Mine' })
    const other = await createDoc(deps, 'ana', 'acme', { title: 'Other', kind: 'note' })

    await expect(listDocComments(deps, 'eve', 'acme', docId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(addDocComment(deps, 'eve', 'acme', docId, { body: 'Hi' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(editDocComment(deps, 'mia', 'acme', other.id, comment.id, { body: 'Moved' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('goes with its document, and keeps comments of a deleted account with no author', async () => {
    await addDocComment(deps, 'mia', 'acme', docId, { body: 'Mine' })
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, 'mia'))
    await db.delete(users).where(eq(users.id, 'mia'))

    expect((await listDocComments(deps, 'ana', 'acme', docId))[0]).toMatchObject({ author: null, body: 'Mine' })

    await deleteDoc(deps, 'ana', 'acme', docId)
    await expect(listDocComments(deps, 'ana', 'acme', docId)).rejects.toMatchObject({ code: 'not_found' })
  })
})
