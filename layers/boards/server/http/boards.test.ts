import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER, workspaceTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { newCard } from '../../shared/defaults'
import type { CardId } from '../../shared/ids'
import type { Op } from '../../shared/ops'
import type { Db } from '#layers/core/server/db/client'
import { REF, seedRefTargets } from '../usecases/ref-fixture'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const zed: User = { id: 'zed', email: 'zed@example.com', name: 'Zed' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

let app: App
let database: Db
let evilId: string
let acmeId: string
let projectId: string
let evilProjectId: string
/** What reached Acme's workspace topic. */
let announced: unknown[]

beforeEach(async () => {
  const db = await createTestDb()
  database = db
  await db.insert(users).values([ana, mia, zed, eve].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  acmeId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
  evilId = (await (await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })).json()).workspace.id
  await db.insert(workspaceMembers).values([{ workspaceId: acmeId, userId: mia.id, role: 'member' }, { workspaceId: acmeId, userId: zed.id, role: 'member' }])
  projectId = (await (await callApi(app, 'POST', '/api/workspaces/acme/projects', { as: ana, body: { name: 'Launch' } })).json()).id
  evilProjectId = (await (await callApi(app, 'POST', '/api/workspaces/evil/projects', { as: eve, body: { name: 'Plot' } })).json()).id
  announced = []
  bus.subscribe([workspaceTopic(acmeId)], message => announced.push(message))
})
afterEach(() => app.dispose())

const base = '/api/workspaces/acme/boards'
const tab = { [CLIENT_ID_HEADER]: 'tab-1234abcd' }

async function createBoard(body: object = {}, as = mia, slug = 'acme') {
  const response = await callApi(app, 'POST', `/api/workspaces/${slug}/boards`, { as, body })
  const board = (await response.json()) as { id: CardId }
  announced = []
  return board.id
}

const ops = (list: ReadonlyArray<Op>, as = mia, extra: { batchId?: string, headers?: Record<string, string>, slug?: string } = {}) =>
  callApi(app, 'POST', `/api/workspaces/${extra.slug ?? 'acme'}/boards/ops`, {
    as,
    body: { ops: list, ...extra.batchId === undefined ? {} : { batchId: extra.batchId } },
    headers: extra.headers
  })

const create = (boardId: CardId, type: 'note' | 'board' | 'todo' = 'note') => {
  const card = newCard(type, { boardId })
  return { card, op: { _tag: 'create', card } as Op }
}

describe('boards', () => {
  it('POST creates a top-level board: 201 with the summary, announced with the tab', async () => {
    const response = await callApi(app, 'POST', base, { as: mia, body: { title: ' Ideas ', projectId }, headers: tab })

    expect(response.status).toBe(201)
    const board = await response.json()
    expect(board).toEqual({ id: expect.any(String), title: 'Ideas', icon: null, projectId, createdBy: 'mia', createdAt: expect.any(Number), updatedAt: expect.any(Number) })
    expect(announced).toEqual([{ scope: 'boards', boardIds: [board.id], origin: 'tab-1234abcd' }])
  })

  it('POST answers another workspace\'s project with 404 not_found, and a bad body with 400', async () => {
    const other = await callApi(app, 'POST', base, { as: mia, body: { projectId: evilProjectId } })
    expect(other.status).toBe(404)
    expect(await other.json()).toMatchObject({ statusMessage: 'Project not found', data: { code: 'not_found' } })
    expect(announced).toEqual([])

    const bad = await callApi(app, 'POST', base, { as: mia, body: { title: ' ' } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).data.issues).toEqual(expect.arrayContaining([{ path: ['title'], message: 'Enter a title' }]))
  })

  it('GET lists the top-level boards, filtered by project and none', async () => {
    const plain = await createBoard({ title: 'Plain' })
    const inProject = await createBoard({ title: 'Brief', projectId })
    await createBoard({ title: 'Evil' }, eve, 'evil')
    const ids = async (query = '') => (await (await callApi(app, 'GET', `${base}${query}`, { as: zed })).json()).map((b: { id: string }) => b.id)

    expect(await ids()).toEqual([inProject, plain])
    expect(await ids('?projectId=none')).toEqual([plain])
    expect(await ids(`?projectId=${projectId}`)).toEqual([inProject])
    expect((await callApi(app, 'GET', `${base}?projectId=${evilProjectId}`, { as: zed })).status).toBe(404)
  })

  it('GET one returns the board, its breadcrumb and its cards', async () => {
    const top = await createBoard({ title: 'Top', projectId })
    const nested = create(top, 'board')
    const note = create(nested.card.id, 'note')
    await ops([nested.op, note.op])

    const response = await callApi(app, 'GET', `${base}/${nested.card.id}`, { as: zed })

    expect(response.status).toBe(200)
    const view = await response.json()
    expect(view.board).toMatchObject({ id: nested.card.id, type: 'board', boardId: top })
    expect(view.path.map((b: { id: string }) => b.id)).toEqual([top, nested.card.id])
    expect(view.projectId).toBe(projectId)
    expect(view.cards.map((c: { id: string }) => c.id)).toEqual([note.card.id])
    expect(view.cards[0].content).toMatchObject({ markdown: '', text: '' })
  })

  it('POST /ops applies a batch: the new revs, announced once with the tab', async () => {
    const top = await createBoard()
    const note = create(top)

    const response = await ops([note.op, { _tag: 'update', id: note.card.id, rev: 0, set: { x: 5 } }], mia, { headers: tab })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [{ id: note.card.id, rev: 1 }] })
    expect(announced).toEqual([{ scope: 'boards', boardIds: [top], origin: 'tab-1234abcd' }])
  })

  it('a move between two boards announces both', async () => {
    const a = await createBoard()
    const b = await createBoard()
    const note = create(a)
    await ops([note.op])
    announced = []

    const response = await ops([{ _tag: 'move', id: note.card.id, rev: 1, to: { boardId: b, columnId: null } }], mia, { headers: tab })

    expect(response.status).toBe(200)
    expect(announced).toHaveLength(1)
    const [change] = announced as Array<{ scope: string, boardIds: string[], origin: string }>
    expect(change).toMatchObject({ scope: 'boards', origin: 'tab-1234abcd' })
    expect([...change!.boardIds].sort()).toEqual([a, b].sort())
  })

  it('a retried batch gets the first answer and announces nothing more', async () => {
    const top = await createBoard()
    const note = create(top)
    const first = await ops([note.op], mia, { batchId: 'batch-0001' })
    announced = []

    const again = await ops([note.op], mia, { batchId: 'batch-0001' })

    expect(await again.json()).toEqual(await first.json())
    expect(announced).toEqual([])
    const different = await ops([create(top).op], mia, { batchId: 'batch-0001' })
    expect(different.status).toBe(400)
    expect((await different.json()).data.code).toBe('invalid')
  })

  it('a stale rev answers 409 conflict, revision_conflict, with the conflicting ids in data.ids', async () => {
    const top = await createBoard()
    const a = create(top)
    const b = create(top)
    await ops([a.op, b.op])
    await ops([{ _tag: 'update', id: b.card.id, rev: 1, set: { x: 1 } }], zed)
    announced = []

    const response = await ops([{ _tag: 'update', id: a.card.id, rev: 1, set: { x: 9 } }, { _tag: 'update', id: b.card.id, rev: 1, set: { x: 9 } }])

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ statusCode: 409, data: { code: 'conflict', reason: 'revision_conflict', ids: [b.card.id] } })
    expect(announced).toEqual([])
  })

  it('answers a taken card id with 409 id_conflict, and a missing card with 404', async () => {
    const top = await createBoard()
    const note = create(top)
    await ops([note.op])

    const taken = await ops([{ _tag: 'create', card: newCard('note', { boardId: top, id: note.card.id }) }])
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ data: { code: 'conflict', reason: 'id_conflict' } })

    const missing = await ops([{ _tag: 'update', id: newCard('note', { boardId: top }).id, rev: 1, set: { x: 1 } }])
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ data: { code: 'not_found' } })
  })

  it('answers a rejected op, a cycle and an over-limit batch with 400 invalid', async () => {
    const top = await createBoard()
    const inner = create(top, 'board')
    await ops([inner.op])

    const cycle = await ops([{ _tag: 'move', id: inner.card.id, rev: 1, to: { boardId: inner.card.id, columnId: null } }])
    expect(cycle.status).toBe(400)
    expect(await cycle.json()).toMatchObject({ data: { code: 'invalid' } })

    const noBoard = await callApi(app, 'POST', `${base}/ops`, { as: mia, body: { ops: [{ _tag: 'create', card: { ...newCard('note', { boardId: top }), boardId: null } }] } })
    expect(noBoard.status).toBe(400)
    expect(await noBoard.json()).toMatchObject({ data: { code: 'invalid' } })

    const tooMany = await ops(Array.from({ length: 501 }, () => create(top).op))
    expect(tooMany.status).toBe(400)
    expect(await tooMany.json()).toMatchObject({ data: { code: 'invalid' } })
    expect((await (await callApi(app, 'GET', `${base}/${top}`, { as: mia })).json()).cards.map((c: { id: string }) => c.id)).toEqual([inner.card.id])
  })

  it('answers deleting a top-level board by another member with 403, and restoring it with 409 until its board is back', async () => {
    const top = await createBoard()
    const note = create(top)
    await ops([note.op])

    const refused = await ops([{ _tag: 'delete', id: top, rev: 1 }], zed)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ data: { code: 'forbidden' } })

    await ops([{ _tag: 'delete', id: note.card.id, rev: 1 }])
    expect((await ops([{ _tag: 'delete', id: top, rev: 1 }], ana)).status).toBe(200)
    const orphan = await ops([{ _tag: 'restore', id: note.card.id, rev: 2 }])
    expect(orphan.status).toBe(409)
    expect(await orphan.json()).toMatchObject({ statusMessage: 'Restore its board first', data: { code: 'conflict' } })
  })

  it('needs a session (401), hides the workspace from non-members and other workspaces\' boards (404)', async () => {
    const top = await createBoard()
    const theirs = await createBoard({}, eve, 'evil')

    expect((await callApi(app, 'GET', base)).status).toBe(401)
    expect((await callApi(app, 'POST', `${base}/ops`, { body: { ops: [] } })).status).toBe(401)
    for (const [method, path, body] of [['GET', base], ['GET', `${base}/${top}`], ['POST', base, {}], ['POST', `${base}/ops`, { ops: [] }]] as const) {
      expect((await callApi(app, method, path, { as: eve, body })).status, `${method} ${path}`).toBe(404)
    }
    expect((await callApi(app, 'GET', `${base}/${theirs}`, { as: mia })).status).toBe(404)
    const crossOps = await ops([{ _tag: 'delete', id: theirs, rev: 1 }], mia)
    expect(crossOps.status).toBe(404)
    expect(await (await callApi(app, 'GET', `/api/workspaces/evil/boards/${theirs}`, { as: eve })).json()).toMatchObject({ board: { rev: 1, deletedAt: null } })
    const reuse = await ops([{ _tag: 'create', card: newCard('note', { boardId: top, id: theirs }) }])
    expect(reuse.status).toBe(409)
    expect(await reuse.json()).toMatchObject({ data: { reason: 'id_conflict' } })
  })
})

describe('ref targets (phase 2 S2)', () => {
  beforeEach(() => seedRefTargets(database, acmeId, evilId))

  const refs = (targets: string, as = mia, slug = 'acme') =>
    callApi(app, 'GET', `/api/workspaces/${slug}/boards/refs?targets=${encodeURIComponent(targets)}`, { as })
  const search = (q: string, as = mia, slug = 'acme') =>
    callApi(app, 'GET', `/api/workspaces/${slug}/boards/ref-search?q=${encodeURIComponent(q)}`, { as })

  it('GET refs resolves mixed kinds in order, one missing', async () => {
    const response = await refs(`doc:${REF.doc},issue:${REF.issue},idea:nope`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { kind: 'doc', targetId: REF.doc, found: true, label: 'Login spec', detail: 'spec' },
      { kind: 'issue', targetId: REF.issue, found: true, label: 'ENG-1 Fix login', detail: 'Todo' },
      { kind: 'idea', targetId: 'nope', found: false }
    ])
  })

  it('GET refs answers empty, malformed or over 100 targets with 400', async () => {
    for (const bad of ['', 'doc', 'url:x', `doc:${'x'.repeat(65)}`, Array.from({ length: 101 }, (_, i) => `doc:d${i}`).join(',')]) {
      const response = await refs(bad)
      expect(response.status, bad.slice(0, 20)).toBe(400)
    }
    expect((await refs(Array.from({ length: 100 }, (_, i) => `doc:d${i}`).join(','))).status).toBe(200)
  })

  it('GET ref-search finds by identifier and by title, issues first', async () => {
    expect((await (await search('ENG-1')).json()).map((hit: { id: string }) => hit.id)).toEqual([REF.issue])
    expect(await (await search('login')).json()).toEqual([
      { kind: 'issue', id: REF.issue, label: 'ENG-1 Fix login', detail: 'Todo' },
      { kind: 'doc', id: REF.doc, label: 'Login spec', detail: 'spec' },
      { kind: 'idea', id: REF.idea, label: 'Passkeys for login', detail: 'new' }
    ])
    expect((await search('')).status).toBe(400)
    expect((await search('x'.repeat(101))).status).toBe(400)
  })

  it('never answers another workspace\'s items, nor issues of a team the caller is not in', async () => {
    expect(await (await refs(`issue:${REF.evilIssue},doc:${REF.evilDoc}`)).json()).toEqual([
      { kind: 'issue', targetId: REF.evilIssue, found: false },
      { kind: 'doc', targetId: REF.evilDoc, found: false }
    ])
    expect(await (await refs(`issue:${REF.issue}`, zed)).json()).toEqual([{ kind: 'issue', targetId: REF.issue, found: false }])
    expect((await (await search('login', zed)).json()).map((hit: { kind: string }) => hit.kind)).toEqual(['doc', 'idea'])
    expect(await (await search('evil')).json()).toEqual([])
  })

  it('answers non-members with 404', async () => {
    expect((await refs(`doc:${REF.doc}`, eve)).status).toBe(404)
    expect((await search('login', eve)).status).toBe(404)
  })
})
