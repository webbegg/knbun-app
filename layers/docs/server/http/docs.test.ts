import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER, workspaceTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { createDoc, updateDoc } from '../usecases/docs'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let app: App
let db: Database
let workspaceId: string
let projectId: string
/** What reached the workspace topic. */
let announced: unknown[]

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, mia, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
  await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
  projectId = (await (await callApi(app, 'POST', '/api/workspaces/acme/projects', { as: ana, body: { name: 'Launch' } })).json()).id
  announced = []
  bus.subscribe([workspaceTopic(workspaceId)], message => announced.push(message))
})
afterEach(() => app.dispose())

const base = '/api/workspaces/acme/docs'
const tab = { [CLIENT_ID_HEADER]: 'tab-1234abcd' }
const anaAuthor = { id: 'ana', name: 'Ana', kind: 'human' }

async function create(body: object = { title: 'Plan', kind: 'spec' }, as = ana) {
  const doc = (await (await callApi(app, 'POST', base, { as, body })).json()) as { id: string, version: number }
  announced = []
  return doc
}

describe('documents', () => {
  it('POST creates: 201 with the document, announced with the tab', async () => {
    const response = await callApi(app, 'POST', base, { as: ana, body: { title: ' Plan ', kind: 'spec', body: '# Plan', projectId }, headers: tab })

    expect(response.status).toBe(201)
    const doc = await response.json()
    expect(doc).toEqual({
      id: expect.any(String),
      title: 'Plan',
      kind: 'spec',
      projectId,
      parentId: null,
      version: 1,
      body: '# Plan',
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
      createdBy: anaAuthor,
      updatedBy: anaAuthor
    })
    expect(announced).toEqual([{ scope: 'docs', documentId: doc.id, projectId, origin: 'tab-1234abcd' }])
  })

  it('POST answers a bad body with 400 and its issues', async () => {
    const response = await callApi(app, 'POST', base, { as: ana, body: { title: ' ', kind: 'essay' } })

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues).toEqual(expect.arrayContaining([{ path: ['title'], message: 'Enter a title' }, expect.objectContaining({ path: ['kind'] })]))
  })

  it('GET lists summaries, filtered by project, none and kind', async () => {
    const top = await create({ title: 'Handbook', kind: 'guidance', body: 'Be kind' })
    const inProject = await create({ title: 'Brief', kind: 'spec', projectId })

    const all = await callApi(app, 'GET', base, { as: mia })
    expect(all.status).toBe(200)
    const items = await all.json()
    expect(items.map((doc: { id: string }) => doc.id)).toEqual([inProject.id, top.id])
    expect(items[1]).toEqual({ id: top.id, title: 'Handbook', kind: 'guidance', projectId: null, parentId: null, version: 1, updatedAt: expect.any(Number), updatedBy: anaAuthor })

    const ids = async (query: string) => (await (await callApi(app, 'GET', `${base}?${query}`, { as: mia })).json()).map((doc: { id: string }) => doc.id)
    expect(await ids('projectId=none')).toEqual([top.id])
    expect(await ids(`projectId=${projectId}`)).toEqual([inProject.id])
    expect(await ids('kind=guidance')).toEqual([top.id])
    expect(await ids(`projectId=${projectId}&kind=guidance`)).toEqual([])
    expect((await callApi(app, 'GET', `${base}?kind=essay`, { as: mia })).status).toBe(400)
  })

  it('GET /search returns summaries with a snippet, title matches first', async () => {
    const inBody = await create({ title: 'Notes', kind: 'note', body: 'about the rocket' })
    const inTitle = await create({ title: 'Rocket', kind: 'note', projectId })

    const response = await callApi(app, 'GET', `${base}/search?q=rocket`, { as: mia })
    expect(response.status).toBe(200)
    const results = await response.json()
    expect(results.map((doc: { id: string }) => doc.id)).toEqual([inTitle.id, inBody.id])
    expect(results[1]).toMatchObject({ snippet: 'about the rocket' })
    expect(results[1]).not.toHaveProperty('body')

    expect((await (await callApi(app, 'GET', `${base}/search?q=rocket&projectId=${projectId}&kind=note`, { as: mia })).json()).map((doc: { id: string }) => doc.id))
      .toEqual([inTitle.id])
    for (const query of ['', '?q=a', `?q=${'x'.repeat(101)}`]) {
      const refused = await callApi(app, 'GET', `${base}/search${query}`, { as: mia })
      expect(refused.status).toBe(400)
      expect(await refused.json()).toMatchObject({ data: { code: 'invalid' } })
    }
  })

  it('GET one returns the document; PATCH saves, returns the new version and announces', async () => {
    const doc = await create()

    expect(await (await callApi(app, 'GET', `${base}/${doc.id}`, { as: mia })).json()).toMatchObject({ id: doc.id, body: '', version: 1 })

    const saved = await callApi(app, 'PATCH', `${base}/${doc.id}`, { as: mia, body: { body: 'v2', version: 1 }, headers: tab })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ body: 'v2', version: 2, updatedBy: { id: 'mia', name: 'Mia', kind: 'human' } })
    expect(announced).toEqual([{ scope: 'docs', documentId: doc.id, projectId: null, origin: 'tab-1234abcd' }])
  })

  it('PATCH answers a stale version with 409, and nothing to change with 400', async () => {
    const doc = await create()
    await callApi(app, 'PATCH', `${base}/${doc.id}`, { as: ana, body: { body: 'ana' } })

    const stale = await callApi(app, 'PATCH', `${base}/${doc.id}`, { as: mia, body: { body: 'mia', version: 1 } })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ statusMessage: 'This document changed since you opened it', data: { code: 'conflict' } })
    expect((await callApi(app, 'PATCH', `${base}/${doc.id}`, { as: mia, body: { version: 2 } })).status).toBe(400)
  })

  it('DELETE answers 204 for the creator, 403 for another member, 409 with sub-documents', async () => {
    const doc = await create()
    const child = await create({ title: 'Child', kind: 'note', parentId: doc.id })

    expect((await callApi(app, 'DELETE', `${base}/${child.id}`, { as: mia })).status).toBe(403)
    const blocked = await callApi(app, 'DELETE', `${base}/${doc.id}`, { as: ana })
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ statusMessage: 'Move or delete its sub-documents first' })

    const response = await callApi(app, 'DELETE', `${base}/${child.id}`, { as: ana, headers: tab })
    expect(response.status).toBe(204)
    expect(announced).toEqual([{ scope: 'docs', documentId: child.id, projectId: null, origin: 'tab-1234abcd' }])
    expect((await callApi(app, 'GET', `${base}/${child.id}`, { as: ana })).status).toBe(404)
  })

  it('lists revisions without bodies and returns one with its body', async () => {
    const doc = await create({ title: 'Plan', kind: 'spec', body: 'first' })

    const list = await callApi(app, 'GET', `${base}/${doc.id}/revisions`, { as: mia })
    expect(list.status).toBe(200)
    const revisions = await list.json()
    expect(revisions).toEqual([{ id: expect.any(String), title: 'Plan', author: anaAuthor, idea: null, createdAt: expect.any(Number), updatedAt: expect.any(Number) }])

    const one = await callApi(app, 'GET', `${base}/${doc.id}/revisions/${revisions[0].id}`, { as: mia })
    expect(one.status).toBe(200)
    expect(await one.json()).toMatchObject({ id: revisions[0].id, title: 'Plan', body: 'first', author: anaAuthor })
    expect((await callApi(app, 'GET', `${base}/${doc.id}/revisions/nope`, { as: mia })).status).toBe(404)
  })

  it('shows the idea on a revision written with an idea id, which never coalesces either way (S1)', async () => {
    // No idea layer here: a bare row is all the history's join needs.
    await db.run(sql`INSERT INTO ideas (id, workspace_id, created_by, client_key, title, note, state, round, created_at, updated_at)
      VALUES ('idea-1', ${workspaceId}, 'ana', 'key-1', 'Try htmx', 'Try htmx', 'proposed', 1, 1, 1)`)
    const doc = await create({ title: 'Plan', kind: 'spec', body: 'first' })
    const patch = (body: string) => callApi(app, 'PATCH', `${base}/${doc.id}`, { as: ana, body: { body } })
    const fromIdea = (body: string, ideaId = 'idea-1') =>
      app.runtime.runPromise(updateDoc('ana', 'acme', doc.id, { body }, { ideaId }).pipe(Effect.provide(liveUpdatesOn(null))) as never)
    const history = async () => (await (await callApi(app, 'GET', `${base}/${doc.id}/revisions`, { as: mia })).json()) as { id: string, idea: unknown }[]

    // The same author's edit right before: it coalesces into the first revision.
    expect((await patch('own edit')).status).toBe(200)
    expect(await history()).toHaveLength(1)

    // A write carrying an idea id still inserts a new revision, and the list shows the idea.
    await fromIdea('from the idea')
    const afterIdea = await history()
    expect(afterIdea.map(revision => revision.idea)).toEqual([{ id: 'idea-1', title: 'Try htmx' }, null])

    // The same author's plain edit right after inserts its own revision; the idea's is unchanged.
    expect((await patch('after the idea')).status).toBe(200)
    const after = await history()
    expect(after.map(revision => revision.idea)).toEqual([null, { id: 'idea-1', title: 'Try htmx' }, null])
    expect(after[1]!.id).toBe(afterIdea[0]!.id)
    const kept = await callApi(app, 'GET', `${base}/${doc.id}/revisions/${afterIdea[0]!.id}`, { as: mia })
    expect(await kept.json()).toMatchObject({ body: 'from the idea', idea: { id: 'idea-1', title: 'Try htmx' } })

    // Another write from the idea inserts again, even right after the first one.
    await fromIdea('second from the idea')
    expect((await history()).map(revision => revision.idea)).toEqual([{ id: 'idea-1', title: 'Try htmx' }, null, { id: 'idea-1', title: 'Try htmx' }, null])
  })

  it('records the idea on a created document\'s first revision', async () => {
    await db.run(sql`INSERT INTO ideas (id, workspace_id, created_by, client_key, title, note, state, round, created_at, updated_at)
      VALUES ('idea-2', ${workspaceId}, 'ana', 'key-2', 'Pitch it', 'Pitch it', 'proposed', 1, 1, 1)`)
    const created = await app.runtime.runPromise(createDoc('ana', 'acme', { title: 'Pitch', kind: 'spec', body: 'p' }, { ideaId: 'idea-2' }).pipe(Effect.provide(liveUpdatesOn(null))) as never) as { id: string }
    const list = await callApi(app, 'GET', `${base}/${created.id}/revisions`, { as: mia })
    expect((await list.json()).map((revision: { idea: unknown }) => revision.idea)).toEqual([{ id: 'idea-2', title: 'Pitch it' }])
  })

  it('adds, edits, lists and deletes comments, announcing each', async () => {
    const doc = await create()

    const added = await callApi(app, 'POST', `${base}/${doc.id}/comments`, { as: mia, body: { body: ' Looks good ' }, headers: tab })
    expect(added.status).toBe(201)
    const comment = await added.json()
    expect(comment).toEqual({ id: expect.any(String), documentId: doc.id, author: { id: 'mia', name: 'Mia', kind: 'human' }, body: 'Looks good', createdAt: expect.any(Number), editedAt: null })

    expect((await callApi(app, 'PATCH', `${base}/${doc.id}/comments/${comment.id}`, { as: ana, body: { body: 'Mine now' } })).status).toBe(403)
    const edited = await callApi(app, 'PATCH', `${base}/${doc.id}/comments/${comment.id}`, { as: mia, body: { body: 'Great' } })
    expect(edited.status).toBe(200)
    expect(await edited.json()).toMatchObject({ body: 'Great', editedAt: expect.any(Number) })
    expect((await (await callApi(app, 'GET', `${base}/${doc.id}/comments`, { as: ana })).json()).map((c: { body: string }) => c.body)).toEqual(['Great'])

    expect((await callApi(app, 'DELETE', `${base}/${doc.id}/comments/${comment.id}`, { as: mia })).status).toBe(204)
    expect(announced).toHaveLength(3)
    expect(announced[0]).toEqual({ scope: 'docs', documentId: doc.id, projectId: null, origin: 'tab-1234abcd' })
  })

  it('needs a session (401) and hides the workspace from non-members (404)', async () => {
    const doc = await create()

    expect((await callApi(app, 'GET', base)).status).toBe(401)
    expect((await callApi(app, 'POST', base, { body: { title: 'X', kind: 'note' } })).status).toBe(401)
    for (const [method, path] of [['GET', base], ['GET', `${base}/${doc.id}`], ['GET', `${base}/search?q=plan`], ['GET', `${base}/${doc.id}/comments`]] as const) {
      expect((await callApi(app, method, path, { as: bob })).status).toBe(404)
    }
    expect((await callApi(app, 'PATCH', `${base}/${doc.id}`, { as: bob, body: { title: 'Mine' } })).status).toBe(404)
  })
})
