import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { projects } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createAgentRepository } from '../infrastructure/agent-repository'
import { createAgent } from '../usecases/testing'
import { connectMcp } from './testing'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }

describe('MCP document tools (S8)', () => {
  let app: App
  let db: Db
  let token: string
  let client: Awaited<ReturnType<typeof connectMcp>>
  /** Docs changes that reached the bus. */
  let docsEvents: Record<string, unknown>[]

  const call = (name: string, args: Record<string, unknown> = {}) => client.call(name, args)
  const createDoc = async (args: Record<string, unknown>) => {
    const result = await call('create_doc', { body: '', kind: 'note', ...args })
    expect(result.isError, result.text).toBe(false)
    return result.json() as { id: string, version: number, projectId: string | null }
  }

  afterEach(() => app.dispose())

  beforeEach(async () => {
    db = await createTestDb()
    const workspaces = createWorkspaceRepository(db)
    await db.insert(users).values([
      { ...ana, passwordHash: 'x', emailVerifiedAt: new Date() },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(projects).values([
      { id: 'p-launch', workspaceId: workspace.id, name: 'Launch', status: 'started', repoUrl: 'git@github.com:acme/launch.git' },
      { id: 'p-beta', workspaceId: workspace.id, name: 'Beta', status: 'planned' }
    ])
    token = (await createAgent(
      { agents: createAgentRepository(db), workspaces, tokens: { tokens: createTokenRepository(db) } },
      'ana', 'acme', { name: 'Claude' }
    )).token
    docsEvents = []
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, {
      bus: {
        ...bus,
        publish: (topic, event) => {
          if (event.scope === 'docs') {
            docsEvents.push(event)
          }
          bus.publish(topic, event)
        }
      }
    })
    client = await connectMcp(app.mcp, token)
  })

  it('creates a document as the agent, marked as an agent\'s, and announces it to every tab', async () => {
    const doc = await createDoc({ title: 'Plan', body: '# Plan', kind: 'spec', project: 'launch' })

    expect(doc).toMatchObject({ title: 'Plan', body: '# Plan', kind: 'spec', projectId: 'p-launch', version: 1, createdBy: { name: 'Claude', kind: 'agent' } })
    expect(docsEvents).toEqual([{ scope: 'docs', documentId: doc.id, projectId: 'p-launch', origin: null }])
  })

  it('lists documents as summaries: all, workspace-level, one project\'s, and by kind', async () => {
    const top = await createDoc({ title: 'Handbook', kind: 'guidance', body: 'long body' })
    const launch = await createDoc({ title: 'Brief', kind: 'spec', project: 'Launch' })

    const all = (await call('list_docs')).json()
    expect(all.map((doc: { id: string }) => doc.id)).toEqual([launch.id, top.id])
    expect(Object.keys(all[0]).sort()).toEqual(['id', 'kind', 'parentId', 'projectId', 'title', 'updatedAt', 'updatedBy', 'version'])
    expect((await call('list_docs', { project: null })).json().map((doc: { id: string }) => doc.id)).toEqual([top.id])
    expect((await call('list_docs', { project: 'none' })).json().map((doc: { id: string }) => doc.id)).toEqual([top.id])
    expect((await call('list_docs', { project: 'LAUNCH' })).json().map((doc: { id: string }) => doc.id)).toEqual([launch.id])
    expect((await call('list_docs', { kind: 'guidance' })).json().map((doc: { id: string }) => doc.id)).toEqual([top.id])
  })

  it('reads a document with its version, and searches', async () => {
    const doc = await createDoc({ title: 'Rocket notes', body: 'fuel and more' })

    expect((await call('get_doc', { id: doc.id })).json()).toMatchObject({ id: doc.id, body: 'fuel and more', version: 1 })
    const results = (await call('search_docs', { query: 'FUEL' })).json()
    expect(results).toEqual([expect.objectContaining({ id: doc.id, snippet: 'fuel and more' })])
    expect(results[0]).not.toHaveProperty('body')
    expect(await call('search_docs', { query: 'fuel', project: 'Beta' })).toMatchObject({ isError: false, text: '[]' })
    expect(await call('search_docs', { query: 'f' })).toMatchObject({ isError: true })
  })

  it('updates with the version it read, returns the next one, and refuses a stale one', async () => {
    const doc = await createDoc({ title: 'Plan' })
    docsEvents = []

    const updated = await call('update_doc', { id: doc.id, body: 'v2', version: 1 })
    expect(updated.json()).toMatchObject({ body: 'v2', version: 2 })
    expect(docsEvents).toEqual([{ scope: 'docs', documentId: doc.id, projectId: null, origin: null }])

    const stale = await call('update_doc', { id: doc.id, body: 'v3', version: 1 })
    expect(stale).toMatchObject({ isError: true, text: 'This document changed since you opened it' })
    expect((await call('update_doc', { id: doc.id, body: 'v3' })).json()).toMatchObject({ version: 3 })
  })

  it('answers an unknown project, another workspace\'s document and bad input with an error the agent can read', async () => {
    const theirs = (await (await callApi(app, 'POST', '/api/workspaces/evil/docs', {
      as: { id: 'eve', email: 'eve@example.com', name: 'Eve' }, body: { title: 'Secret', kind: 'note' }
    })).json()) as { id: string }

    expect(await call('list_docs', { project: 'Nope' })).toMatchObject({ isError: true, text: expect.stringContaining('Unknown project "Nope"') })
    expect(await call('create_doc', { title: 'X', body: '', kind: 'note', project: 'Nope' })).toMatchObject({ isError: true })
    expect(await call('get_doc', { id: theirs.id })).toMatchObject({ isError: true, text: 'Document not found' })
    expect(await call('update_doc', { id: theirs.id, body: 'mine' })).toMatchObject({ isError: true, text: 'Document not found' })
    expect(await call('create_doc', { title: ' ', body: '', kind: 'note' })).toMatchObject({ isError: true, text: expect.stringContaining('title') })
  })

  it('get_project lists the guidance that applies, the workspace\'s first, without bodies, and the repo URL', async () => {
    const style = await createDoc({ title: 'Style', kind: 'guidance', body: 'workspace rules' })
    const testing = await createDoc({ title: 'Testing', kind: 'guidance', project: 'Launch', body: 'project rules' })
    await createDoc({ title: 'Beta rules', kind: 'guidance', project: 'Beta' })
    await createDoc({ title: 'Not guidance', kind: 'spec', project: 'Launch' })

    const project = (await call('get_project', { project: 'Launch' })).json()
    expect(project.repoUrl).toBe('git@github.com:acme/launch.git')
    expect(project.guidance).toEqual([
      { id: style.id, title: 'Style', origin: 'workspace' },
      { id: testing.id, title: 'Testing', origin: 'project' }
    ])
    expect((await call('get_project', { project: 'Beta' })).json()).toMatchObject({ repoUrl: null })
  })

  it('lets one of two concurrent update_doc calls at the same version through, in separate sessions', async () => {
    const doc = await createDoc({ title: 'Plan' })
    const other = await connectMcp(app.mcp, token)

    const results = await Promise.all([
      client.call('update_doc', { id: doc.id, body: 'one', version: 1 }),
      other.call('update_doc', { id: doc.id, body: 'two', version: 1 })
    ])

    expect(results.map(result => result.isError).sort()).toEqual([false, true])
    expect(results.find(result => result.isError)?.text).toBe('This document changed since you opened it')
  })

  it('lets one of a concurrent HTTP save and update_doc at the same version through', async () => {
    const doc = await createDoc({ title: 'Plan' })

    const [http, mcp] = await Promise.all([
      callApi(app, 'PATCH', `/api/workspaces/acme/docs/${doc.id}`, { as: ana, body: { body: 'from the app', version: 1 } }),
      call('update_doc', { id: doc.id, body: 'from the agent', version: 1 })
    ])

    expect([http.status === 200, !mcp.isError].sort()).toEqual([false, true])
    if (http.status !== 200) {
      expect(http.status).toBe(409)
    } else {
      expect(mcp.text).toBe('This document changed since you opened it')
    }
    expect((await call('get_doc', { id: doc.id })).json()).toMatchObject({ version: 2 })
  })
})
