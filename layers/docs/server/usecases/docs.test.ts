import { beforeEach, describe, expect, it } from 'vitest'
import { Deferred, Effect } from 'effect'
import { eq, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { createProjectUpdateRepository } from '#layers/projects/server/infrastructure/project-update-repository'
import { createProjectMilestoneRepository } from '#layers/projects/server/infrastructure/project-milestone-repository'
import { createProject, deleteProject } from '#layers/projects/server/usecases/testing'
import type { ProjectDeps } from '#layers/projects/server/usecases/testing'
import { DOC_BODY_MAX, DOC_TITLE_MAX, REVISION_COALESCE_MS } from '../../shared/domain'
import type { Doc } from '../../shared/domain'
import { createDocumentRepository } from '../infrastructure/document-repository'
import { createDocCommentRepository } from '../infrastructure/comment-repository'
import { createDoc, deleteDoc, getDoc, getRevision, listDocs, listRevisions, searchDocs, updateDoc } from './testing'
import type { DocDeps } from './testing'

describe('documents', () => {
  let db: Db
  let deps: DocDeps
  let projectDeps: ProjectDeps
  let now: number
  let launchId: string
  let siteId: string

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
    projectDeps = {
      projects: createProjectRepository(db),
      updates: createProjectUpdateRepository(db),
      milestones: createProjectMilestoneRepository(db),
      workspaces: createWorkspaceRepository(db),
      events: { publish: () => {} }
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'bot', email: 'bot@example.com', name: 'Scout', passwordHash: 'x', kind: 'agent' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values([
      { workspaceId: workspace.id, userId: 'mia', role: 'member' },
      { workspaceId: workspace.id, userId: 'bot', role: 'member' }
    ])
    launchId = (await createProject(projectDeps, 'ana', 'acme', { name: 'Launch' })).id
    siteId = (await createProject(projectDeps, 'ana', 'acme', { name: 'Site' })).id
  })

  const create = (title: string, more: Partial<Parameters<typeof createDoc>[3]> = {}, actor = 'mia') =>
    createDoc(deps, actor, 'acme', { title, kind: 'note', ...more })

  /** A chain of `levels` documents, each under the previous; the deepest is last. */
  async function chainOf(levels: number, more: Partial<Parameters<typeof createDoc>[3]> = {}): Promise<Doc[]> {
    const chain: Doc[] = []
    for (let level = 1; level <= levels; level++) {
      chain.push(await create(`Level ${level}`, { ...more, parentId: chain.at(-1)?.id ?? null }))
    }
    return chain
  }

  describe('create, get, list (S1)', () => {
    it('creates a document with its first revision, by its author', async () => {
      const doc = await create('  Plan ', { body: '# Plan', kind: 'spec', projectId: launchId })

      expect(doc).toMatchObject({
        title: 'Plan', body: '# Plan', kind: 'spec', projectId: launchId, parentId: null, version: 1,
        createdAt: now, updatedAt: now,
        createdBy: { id: 'mia', name: 'Mia', kind: 'human' },
        updatedBy: { id: 'mia', name: 'Mia', kind: 'human' }
      })
      expect(await getDoc(deps, 'ana', 'acme', doc.id)).toEqual(doc)
      expect(await listRevisions(deps, 'ana', 'acme', doc.id)).toEqual([
        { id: expect.any(String), title: 'Plan', author: { id: 'mia', name: 'Mia', kind: 'human' }, idea: null, createdAt: now, updatedAt: now }
      ])
    })

    it('lists every document, workspace-level ones, or one project\'s, as summaries without the body', async () => {
      const top = await create('Handbook', { body: 'long text' })
      const launch = await create('Brief', { projectId: launchId })
      const site = await create('Audit', { projectId: siteId, kind: 'research' })

      const all = await listDocs(deps, 'mia', 'acme')
      expect(all.map(doc => doc.title)).toEqual(['Audit', 'Brief', 'Handbook'])
      expect(Object.keys(all[2]!).sort()).toEqual(['id', 'kind', 'parentId', 'projectId', 'title', 'updatedAt', 'updatedBy', 'version'])
      expect(all[2]).toEqual({ id: top.id, title: 'Handbook', kind: 'note', projectId: null, parentId: null, version: 1, updatedAt: now, updatedBy: { id: 'mia', name: 'Mia', kind: 'human' } })
      expect((await listDocs(deps, 'mia', 'acme', { projectId: null })).map(doc => doc.id)).toEqual([top.id])
      expect((await listDocs(deps, 'mia', 'acme', { projectId: launchId })).map(doc => doc.id)).toEqual([launch.id])
      expect((await listDocs(deps, 'mia', 'acme', { projectId: siteId, kind: 'research' })).map(doc => doc.id)).toEqual([site.id])
      expect(await listDocs(deps, 'mia', 'acme', { projectId: siteId, kind: 'note' })).toEqual([])
      expect((await listDocs(deps, 'mia', 'acme', { kind: 'research' })).map(doc => doc.id)).toEqual([site.id])
    })

    it('hides everything from non-members, and another workspace\'s documents and projects', async () => {
      const doc = await create('Plan')
      const evilProject = await createProject(projectDeps, 'eve', 'evil', { name: 'Evil' })
      const evilDoc = await createDoc(deps, 'eve', 'evil', { title: 'Theirs', kind: 'note' })

      await expect(getDoc(deps, 'eve', 'acme', doc.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(listDocs(deps, 'eve', 'acme')).rejects.toMatchObject({ code: 'not_found' })
      await expect(updateDoc(deps, 'eve', 'acme', doc.id, { title: 'Mine' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(getDoc(deps, 'mia', 'acme', evilDoc.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(create('Sneaky', { projectId: evilProject.id })).rejects.toMatchObject({ code: 'not_found', message: 'Project not found' })
      await expect(listDocs(deps, 'mia', 'acme', { projectId: evilProject.id })).rejects.toMatchObject({ code: 'not_found' })
      await expect(create('Sneaky', { parentId: evilDoc.id })).rejects.toMatchObject({ code: 'not_found' })
    })

    it('lets the creator, owners and admins delete, and refuses other members', async () => {
      const mine = await create('Mine', {}, 'mia')
      const anas = await create('Ana\'s', {}, 'ana')
      const other = await create('Other', {}, 'bot')

      await expect(deleteDoc(deps, 'mia', 'acme', anas.id)).rejects.toMatchObject({ code: 'forbidden' })
      await deleteDoc(deps, 'mia', 'acme', mine.id)
      await deleteDoc(deps, 'ana', 'acme', other.id)
      await expect(getDoc(deps, 'ana', 'acme', mine.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(getDoc(deps, 'ana', 'acme', other.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(deleteDoc(deps, 'ana', 'acme', mine.id)).rejects.toMatchObject({ code: 'not_found' })
    })

    it('returns the new version from an update', async () => {
      const doc = await create('Plan')

      const updated = await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'v2', version: 1 })
      expect(updated).toMatchObject({ body: 'v2', version: 2 })
      expect(await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'v3', version: updated.version })).toMatchObject({ version: 3 })
    })
  })

  describe('nesting and limits (S2)', () => {
    it('refuses a parent in another project', async () => {
      const parent = await create('Parent', { projectId: launchId })

      await expect(create('Child', { projectId: siteId, parentId: parent.id })).rejects.toMatchObject({ code: 'invalid' })
      await expect(create('Child', { parentId: parent.id })).rejects.toMatchObject({ code: 'invalid' })
      await expect(create('Child', { projectId: launchId, parentId: parent.id })).resolves.toMatchObject({ parentId: parent.id })
    })

    it('nests at most five levels deep', async () => {
      const chain = await chainOf(5)

      await expect(create('Level 6', { parentId: chain[4]!.id })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('5 levels') })
    })

    it('moves a subtree only where it still fits', async () => {
      const chain = await chainOf(4)
      const subtree = await create('Sub')
      await create('Sub child', { parentId: subtree.id })

      await expect(updateDoc(deps, 'mia', 'acme', subtree.id, { parentId: chain[3]!.id })).rejects.toMatchObject({ code: 'invalid' })
      await expect(updateDoc(deps, 'mia', 'acme', subtree.id, { parentId: chain[2]!.id })).resolves.toMatchObject({ parentId: chain[2]!.id })
    })

    it('refuses a move under itself or a descendant, and moves to the top level', async () => {
      const [a, b, c] = await chainOf(3)

      await expect(updateDoc(deps, 'mia', 'acme', a!.id, { parentId: c!.id })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('itself') })
      await expect(updateDoc(deps, 'mia', 'acme', a!.id, { parentId: a!.id })).rejects.toMatchObject({ code: 'invalid' })
      const moved = await updateDoc(deps, 'mia', 'acme', b!.id, { parentId: null })
      expect(moved).toMatchObject({ parentId: null, version: 2 })
      expect(await listRevisions(deps, 'mia', 'acme', b!.id)).toHaveLength(1)
    })

    it('refuses to delete a document with sub-documents', async () => {
      const [parent] = await chainOf(2)

      await expect(deleteDoc(deps, 'mia', 'acme', parent!.id)).rejects.toMatchObject({ code: 'conflict', message: 'Move or delete its sub-documents first' })
    })

    it('deletes a project\'s documents, nested ones too, with the project', async () => {
      const [parent, child] = await chainOf(2, { projectId: launchId })
      const kept = await create('Kept')

      await deleteProject(projectDeps, 'ana', 'acme', launchId)

      await expect(getDoc(deps, 'ana', 'acme', parent!.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(getDoc(deps, 'ana', 'acme', child!.id)).rejects.toMatchObject({ code: 'not_found' })
      expect((await listDocs(deps, 'ana', 'acme')).map(doc => doc.id)).toEqual([kept.id])
    })

    it('caps the workspace\'s documents, also when creates race', async () => {
      const capped = { ...deps, maxDocsPerWorkspace: 2 }
      await createDoc(capped, 'mia', 'acme', { title: 'One', kind: 'note' })

      const results = await Promise.allSettled(['A', 'B', 'C'].map(title => createDoc(capped, 'mia', 'acme', { title, kind: 'note' })))
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason))
        .toEqual([expect.objectContaining({ code: 'invalid', message: expect.stringContaining('up to 2 documents') }), expect.objectContaining({ code: 'invalid' })])
      // Another workspace has its own count.
      await expect(createDoc(capped, 'eve', 'evil', { title: 'Theirs', kind: 'note' })).resolves.toBeDefined()
    })

    it('limits the title and body', async () => {
      await expect(create(' ')).rejects.toMatchObject({ code: 'invalid' })
      await expect(create('x'.repeat(DOC_TITLE_MAX + 1))).rejects.toMatchObject({ code: 'invalid' })
      await expect(create('x'.repeat(DOC_TITLE_MAX))).resolves.toBeDefined()
      await expect(create('Big', { body: 'x'.repeat(DOC_BODY_MAX + 1) })).rejects.toMatchObject({ code: 'invalid' })
      const doc = await create('Big', { body: 'x'.repeat(DOC_BODY_MAX) })
      await expect(updateDoc(deps, 'mia', 'acme', doc.id, { body: 'y'.repeat(DOC_BODY_MAX + 1) })).rejects.toMatchObject({ code: 'invalid' })
    })
  })

  describe('revisions and concurrency (S3)', () => {
    const later = (ms: number) => {
      now += ms
    }

    it('updates the author\'s latest revision for quick saves', async () => {
      const doc = await create('Plan')
      later(1000)
      await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'one' })
      later(1000)
      await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'two' })

      const revisions = await listRevisions(deps, 'mia', 'acme', doc.id)
      expect(revisions).toHaveLength(1)
      expect(await getRevision(deps, 'mia', 'acme', doc.id, revisions[0]!.id)).toMatchObject({ body: 'two', createdAt: now - 2000, updatedAt: now })
    })

    it('starts a new revision when someone else saved in between', async () => {
      const doc = await create('Plan', {}, 'ana')
      later(1000)
      await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'mia' })
      later(1000)
      await updateDoc(deps, 'ana', 'acme', doc.id, { body: 'ana' })

      expect((await listRevisions(deps, 'mia', 'acme', doc.id)).map(revision => revision.author?.id)).toEqual(['ana', 'mia', 'ana'])
    })

    it('starts a new revision once the latest is ten minutes old, however often they saved', async () => {
      const doc = await create('Plan')
      later(REVISION_COALESCE_MS - 1000)
      await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'still the first' })
      later(2000)
      await updateDoc(deps, 'mia', 'acme', doc.id, { body: 'a new one' })

      const revisions = await listRevisions(deps, 'mia', 'acme', doc.id)
      expect(revisions).toHaveLength(2)
      expect(await getRevision(deps, 'mia', 'acme', doc.id, revisions[0]!.id)).toMatchObject({ body: 'a new one' })
      expect(await getRevision(deps, 'mia', 'acme', doc.id, revisions[1]!.id)).toMatchObject({ body: 'still the first' })
    })

    it('records a restore as a new revision, bringing back the title and body', async () => {
      const doc = await create('Plan', { body: 'first' })
      const [first] = await listRevisions(deps, 'mia', 'acme', doc.id)
      later(REVISION_COALESCE_MS + 1000)
      await updateDoc(deps, 'mia', 'acme', doc.id, { title: 'Renamed', body: 'second' })
      const old = await getRevision(deps, 'mia', 'acme', doc.id, first!.id)
      // Within the window of Mia's latest revision: a plain save would update it.
      later(1000)

      const restored = await updateDoc(deps, 'mia', 'acme', doc.id, { title: old.title, body: old.body, restore: true })

      expect(restored).toMatchObject({ title: 'Plan', body: 'first', version: 3 })
      const revisions = await listRevisions(deps, 'mia', 'acme', doc.id)
      expect(revisions.map(revision => revision.title)).toEqual(['Plan', 'Renamed', 'Plan'])
    })

    it('treats restoring the current text as a no-op', async () => {
      const doc = await create('Plan', { body: 'same' })

      const restored = await updateDoc(deps, 'mia', 'acme', doc.id, { title: 'Plan', body: 'same', restore: true })

      expect(restored).toMatchObject({ version: 1 })
      expect(await listRevisions(deps, 'mia', 'acme', doc.id)).toHaveLength(1)
    })

    it('refuses a restore without the revision\'s text', async () => {
      const doc = await create('Plan')

      await expect(updateDoc(deps, 'mia', 'acme', doc.id, { body: 'x', restore: true })).rejects.toMatchObject({ code: 'invalid' })
    })

    it('bumps the version on a kind change without a revision', async () => {
      const doc = await create('Plan')

      expect(await updateDoc(deps, 'mia', 'acme', doc.id, { kind: 'decision' })).toMatchObject({ kind: 'decision', version: 2 })
      expect(await listRevisions(deps, 'mia', 'acme', doc.id)).toHaveLength(1)
    })

    it('refuses a stale version', async () => {
      const doc = await create('Plan')
      await updateDoc(deps, 'ana', 'acme', doc.id, { body: 'ana' })

      await expect(updateDoc(deps, 'mia', 'acme', doc.id, { body: 'mia', version: 1 }))
        .rejects.toMatchObject({ code: 'conflict', message: 'This document changed since you opened it' })
      expect(await getDoc(deps, 'mia', 'acme', doc.id)).toMatchObject({ body: 'ana', version: 2 })
    })

    it('lets exactly one of two concurrent saves at the same version through', async () => {
      const doc = await create('Plan')

      const results = await Promise.allSettled([
        updateDoc(deps, 'mia', 'acme', doc.id, { body: 'mia', version: 1 }),
        updateDoc(deps, 'ana', 'acme', doc.id, { body: 'ana', version: 1 })
      ])

      expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'conflict' })
      expect(await getDoc(deps, 'mia', 'acme', doc.id)).toMatchObject({ version: 2 })
    })

    it('keeps the latest revision equal to the document when saves without a version race', async () => {
      const doc = await create('Plan')

      await Promise.all([
        updateDoc(deps, 'mia', 'acme', doc.id, { title: 'By Mia', body: 'mia' }),
        updateDoc(deps, 'ana', 'acme', doc.id, { title: 'By Ana', body: 'ana' })
      ])

      const current = await getDoc(deps, 'mia', 'acme', doc.id)
      const [latest] = await listRevisions(deps, 'mia', 'acme', doc.id)
      expect(current.version).toBe(3)
      expect(await getRevision(deps, 'mia', 'acme', doc.id, latest!.id)).toMatchObject({ title: current.title, body: current.body })
    })

    it('marks an agent member\'s saves, and keeps revisions once the author is gone', async () => {
      const doc = await create('Plan', {}, 'bot')
      expect(doc.createdBy).toEqual({ id: 'bot', name: 'Scout', kind: 'agent' })
      expect((await listRevisions(deps, 'mia', 'acme', doc.id))[0]!.author).toEqual({ id: 'bot', name: 'Scout', kind: 'agent' })

      await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, 'bot'))
      await db.delete(users).where(eq(users.id, 'bot'))

      expect((await listRevisions(deps, 'mia', 'acme', doc.id))[0]!.author).toBeNull()
      expect(await getDoc(deps, 'mia', 'acme', doc.id)).toMatchObject({ createdBy: null, updatedBy: null })
    })

    it('answers not found when a project delete took the document meanwhile', async () => {
      const doc = await create('Plan', { projectId: launchId })
      // As if the cascade landed between the read and the write.
      const docs = createDocumentRepository(db)
      const racing = { ...deps, docs: { ...docs, latestRevision: async (id: string) => {
        const latest = await docs.latestRevision(id)
        await db.run(sql`DELETE FROM projects WHERE id = ${launchId}`)
        return latest
      } } }

      await expect(updateDoc(racing, 'mia', 'acme', doc.id, { body: 'late' })).rejects.toMatchObject({ code: 'not_found' })
    })

    it('answers a conflict when the version moved on between the read and the guarded write', async () => {
      const doc = await create('Plan')
      // As if another process wrote between the read and the write.
      const docs = createDocumentRepository(db)
      const racing = { ...deps, docs: { ...docs, latestRevision: async (id: string) => {
        const latest = await docs.latestRevision(id)
        await db.run(sql`UPDATE documents SET version = version + 1, body = 'theirs' WHERE id = ${id}`)
        return latest
      } } }

      await expect(updateDoc(racing, 'mia', 'acme', doc.id, { body: 'mine' })).rejects.toMatchObject({ code: 'conflict' })
      expect(await getDoc(deps, 'mia', 'acme', doc.id)).toMatchObject({ body: 'theirs', version: 2 })
      expect(await listRevisions(deps, 'mia', 'acme', doc.id)).toHaveLength(1)
    })
  })

  describe('search (S5)', () => {
    it('ranks title matches first, then the most recently updated', async () => {
      const inBody = await create('Notes', { body: 'Talk about the rocket launch.' })
      now += 1000
      const inTitle = await create('Rocket plan')
      now += 1000
      const newerBody = await create('Diary', { body: 'rocket again' })

      const results = await searchDocs(deps, 'mia', 'acme', '  ROCKET ')

      expect(results.map(result => result.id)).toEqual([inTitle.id, newerBody.id, inBody.id])
      expect(results[2]).toMatchObject({ snippet: 'Talk about the rocket launch.', version: 1 })
      expect(results[2]).not.toHaveProperty('body')
    })

    it('matches % and _ literally', async () => {
      const percent = await create('Growth', { body: 'up 50% this week' })
      await create('Other', { body: 'up 500 this week' })

      expect((await searchDocs(deps, 'mia', 'acme', '50%')).map(result => result.id)).toEqual([percent.id])
      expect(await searchDocs(deps, 'mia', 'acme', 'a_b')).toEqual([])
    })

    it('keeps to the project filter and the workspace', async () => {
      const launch = await create('Launch brief', { projectId: launchId })
      await create('Site brief', { projectId: siteId })
      await createDoc(deps, 'eve', 'evil', { title: 'Evil brief', kind: 'note' })

      expect((await searchDocs(deps, 'mia', 'acme', 'brief', { projectId: launchId })).map(result => result.id)).toEqual([launch.id])
      expect(await searchDocs(deps, 'mia', 'acme', 'brief')).toHaveLength(2)
    })

    it('returns at most 20 results', async () => {
      for (let i = 0; i < 22; i++) {
        await create(`Match ${i}`)
      }

      expect(await searchDocs(deps, 'mia', 'acme', 'match')).toHaveLength(20)
    })

    it('refuses a query under 2 or over 100 characters', async () => {
      await expect(searchDocs(deps, 'mia', 'acme', ' a ')).rejects.toMatchObject({ code: 'invalid' })
      await expect(searchDocs(deps, 'mia', 'acme', 'x'.repeat(101))).rejects.toMatchObject({ code: 'invalid' })
      await expect(searchDocs(deps, 'mia', 'acme', 'ab')).resolves.toEqual([])
    })
  })

  describe('update hook (M4 S11)', () => {
    let reported: Array<{ workspaceId: string, id: string, projectId: string | null, kind: string, body: string }>
    beforeEach(() => {
      reported = []
      deps.hooks = { onUpdated: doc => Effect.sync(() => void reported.push(doc)) }
    })

    it('reports an updated spec document of a project, with its workspace', async () => {
      const spec = await create('Spec', { kind: 'spec', projectId: launchId, body: 'v1' })
      expect(reported).toEqual([])

      await updateDoc(deps, 'mia', 'acme', spec.id, { body: 'v2' })

      // The hook is forked as the write ends and starts at once (R3-001): nothing to wait for.
      expect(reported).toEqual([expect.objectContaining({ id: spec.id, projectId: launchId, kind: 'spec', body: 'v2', workspaceId: expect.any(String) })])
    })

    it('reports nothing for other kinds, workspace-level specs, creations and updates that change nothing', async () => {
      const note = await create('Note', { projectId: launchId })
      const loose = await create('Loose spec', { kind: 'spec' })
      const spec = await create('Spec', { kind: 'spec', projectId: launchId, body: 'v1' })

      await updateDoc(deps, 'mia', 'acme', note.id, { body: 'edited' })
      await updateDoc(deps, 'mia', 'acme', loose.id, { body: 'edited' })
      await updateDoc(deps, 'mia', 'acme', spec.id, { body: 'v1' })

      // A hook starts as its write ends, so the absence is settled once the writes have answered.
      expect(reported).toEqual([])
    })

    it('answers while a hook never completes (the hook is forked, whatever the provider)', async () => {
      const spec = await create('Spec', { kind: 'spec', projectId: launchId, body: 'v1' })
      const gate = Deferred.makeUnsafe<null>()
      let began = false
      deps.hooks = { onUpdated: () => Effect.sync(() => void (began = true)).pipe(Effect.andThen(Deferred.await(gate))) }

      await expect(updateDoc(deps, 'mia', 'acme', spec.id, { body: 'v2' })).resolves.toMatchObject({ body: 'v2', version: 2 })

      // The hook began and is still waiting; letting it go ends its fiber.
      expect(began).toBe(true)
      Deferred.doneUnsafe(gate, Effect.succeed(null))
    }, 2000)

    it('never lets the hook fail or block the write', async () => {
      const spec = await create('Spec', { kind: 'spec', projectId: launchId, body: 'v1' })
      deps.hooks = { onUpdated: () => Effect.die(new Error('defect')) }

      await expect(updateDoc(deps, 'mia', 'acme', spec.id, { body: 'v2' })).resolves.toMatchObject({ body: 'v2', version: 2 })
    })
  })
})
