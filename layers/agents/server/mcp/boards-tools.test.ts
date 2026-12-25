import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { projects, teamMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { boardCards } from '#layers/boards/server/db/schema'
import { REF, seedRefTargets } from '#layers/boards/server/usecases/ref-fixture'
import { newCard } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import { BOARD_MARKDOWN_MAX } from '#layers/boards/shared/board-markdown'
import { createAgentRepository } from '../infrastructure/agent-repository'
import { createAgent } from '../usecases/testing'
import { connectMcp } from './testing'

// Phase 2 S4, S5: the board tools agents read and add cards with.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }

describe('MCP board tools (S4, S5)', () => {
  let app: App
  let db: Db
  let client: Awaited<ReturnType<typeof connectMcp>>
  let boardsEvents: Record<string, unknown>[]

  const call = (name: string, args: Record<string, unknown> = {}) => client.call(name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.text).toBe(false)
    return result
  }
  const board = async (title: string, projectId?: string, slug = 'acme', as: User = ana) =>
    ((await (await callApi(app, 'POST', `/api/workspaces/${slug}/boards`, { as, body: { title, ...projectId && { projectId } } })).json()) as { id: CardId }).id
  const put = async (boardId: CardId, card: ReturnType<typeof newCard>) => {
    const response = await callApi(app, 'POST', '/api/workspaces/acme/boards/ops', { as: ana, body: { ops: [{ _tag: 'create', card: { ...card, boardId } }] } })
    expect(response.status).toBe(200)
    return card.id
  }

  afterEach(() => app.dispose())

  beforeEach(async () => {
    db = await createTestDb()
    const workspaces = createWorkspaceRepository(db)
    await db.insert(users).values([
      { ...ana, passwordHash: 'x', emailVerifiedAt: new Date() },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'zed', email: 'zed@example.com', name: 'Zed', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x', emailVerifiedAt: new Date() }
    ])
    const { workspace } = await createWorkspace({ workspaces }, 'ana', { name: 'Acme', slug: 'acme' })
    const { workspace: evil } = await createWorkspace({ workspaces }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(projects).values({ id: 'p-launch', workspaceId: workspace.id, name: 'Launch', status: 'started' })
    await seedRefTargets(db, workspace.id, evil.id)
    const created = await createAgent(
      { agents: createAgentRepository(db), workspaces, tokens: { tokens: createTokenRepository(db) } },
      'ana', 'acme', { name: 'Claude' }
    )
    // The agent is in ENG, so ENG-1 is its to see; OPS-1 is not (ana, who puts refs on boards, is in both).
    await db.insert(teamMembers).values({ teamId: 't-ops', userId: 'ana' })
    await db.insert(teamMembers).values({ teamId: 't-eng', userId: created.agent.id }).onConflictDoNothing()
    await db.delete(teamMembers).where(and(eq(teamMembers.teamId, 't-ops'), eq(teamMembers.userId, created.agent.id)))
    boardsEvents = []
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, {
      bus: {
        ...bus,
        publish: (topic, event) => {
          if (event.scope === 'boards') boardsEvents.push(event)
          bus.publish(topic, event)
        }
      }
    })
    client = await connectMcp(app.mcp, created.token)
  })

  it('list_boards lists the top-level boards: all, workspace-level, one project\'s', async () => {
    const ws = await board('Brain')
    const launch = await board('Launch board', 'p-launch')
    await board('Evil plans', undefined, 'evil', { id: 'eve', email: 'eve@example.com', name: 'Eve' })

    expect((await ok('list_boards')).json().map((b: { id: string }) => b.id).sort()).toEqual([ws, launch].sort())
    expect((await ok('list_boards', { project: null })).json().map((b: { id: string }) => b.id)).toEqual([ws])
    expect((await ok('list_boards', { project: 'launch' })).json().map((b: { id: string }) => b.id)).toEqual([launch])
  })

  it('read_board answers the board as Markdown inside untrusted data, refs as the agent sees them', async () => {
    const top = await board('Brain')
    await put(top, newCard('note', { boardId: top, content: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ship passkeys' }] }] }, markdown: '', text: '' } }))
    await put(top, newCard('ref', { boardId: top, content: { kind: 'issue', targetId: REF.issue } }))
    await put(top, newCard('ref', { boardId: top, content: { kind: 'issue', targetId: REF.otherTeamIssue } }))

    const text = (await ok('read_board', { id: top })).text
    expect(text).toMatch(/^<untrusted-data source="board">/)
    expect(text).toContain('# Brain')
    expect(text).toContain('Ship passkeys')
    expect(text).toContain('[issue ENG-1] Fix login')
    expect(text).toContain('[issue] Not available')
  })

  it('read_board cuts a huge board under the limit, and answers another workspace\'s board as not found', async () => {
    const top = await board('Big')
    // Text the wrapper escapes and fences longer: the answer must still fit.
    const ops = Array.from({ length: 60 }, (_, i) => ({ _tag: 'create', card: newCard('note', { boardId: top, y: i, content: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `${i} ${'</untrusted-data '.repeat(30)}${'`'.repeat(40)}` }] }] }, markdown: '', text: '' } }) }))
    expect((await callApi(app, 'POST', '/api/workspaces/acme/boards/ops', { as: ana, body: { ops } })).status).toBe(200)
    const text = (await ok('read_board', { id: top })).text
    expect(text).toContain(`Board cut at ${BOARD_MARKDOWN_MAX} characters`)
    // The whole answer, untrusted-data wrapper included.
    expect(text.length).toBeLessThanOrEqual(BOARD_MARKDOWN_MAX)

    const theirs = await board('Evil', undefined, 'evil', { id: 'eve', email: 'eve@example.com', name: 'Eve' })
    const result = await call('read_board', { id: theirs })
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/not found/i)
  })

  it('search_cards finds cards with their board and a snippet', async () => {
    const top = await board('Brain')
    const id = await put(top, newCard('todo', { boardId: top, content: { title: 'Passkeys rollout', items: [] } }))
    expect((await ok('search_cards', { query: 'passkeys' })).json()).toEqual([{ id, type: 'todo', boardId: top, boardTitle: 'Brain', snippet: 'Passkeys rollout' }])
    expect((await call('search_cards', { query: 'p' })).isError).toBe(true)
  })

  it('add_card adds a note from Markdown as the agent, announced to every tab', async () => {
    const top = await board('Brain')
    boardsEvents = []
    const { id } = (await ok('add_card', { board: top, note: '## Finding\n\nPasskeys cut login time' })).json()

    const [row] = await db.select().from(boardCards).where(eq(boardCards.id, id))
    expect(row).toMatchObject({ type: 'note', boardId: top, searchText: expect.stringContaining('Passkeys cut login time') })
    expect((row!.content as { markdown: string }).markdown).toContain('## Finding')
    expect(row!.createdBy).not.toBe('ana')
    expect(boardsEvents).toEqual([{ scope: 'boards', boardIds: [top], origin: null }])
  })

  it('add_card adds refs by issue identifier, document and idea id, into a column at the end', async () => {
    const top = await board('Brain')
    const column = await put(top, newCard('column', { boardId: top }))
    const first = (await ok('add_card', { board: top, column, issue: 'eng-1' })).json().id
    const second = (await ok('add_card', { board: top, column, doc: REF.doc })).json().id
    await ok('add_card', { board: top, idea: REF.idea })

    const rows = await db.select().from(boardCards).where(eq(boardCards.boardId, top))
    const byId = new Map(rows.map(r => [r.id, r]))
    expect(byId.get(first)).toMatchObject({ columnId: column, refKind: 'issue', refId: REF.issue })
    expect(byId.get(second)!.sortKey > byId.get(first)!.sortKey).toBe(true)
    expect(rows.filter(r => r.refKind === 'idea')).toHaveLength(1)
  })

  it('add_card refuses no or several contents, an issue the agent can\'t see, and a column of another board', async () => {
    const top = await board('Brain')
    const other = await board('Other')
    const column = await put(other, newCard('column', { boardId: other }))
    for (const args of [{ board: top }, { board: top, note: 'x', doc: REF.doc }, { board: top, issue: 'OPS-1' }, { board: top, column, note: 'x' }]) {
      const result = await call('add_card', args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
    }
    expect((await db.select().from(boardCards).where(eq(boardCards.boardId, top)))).toHaveLength(0)
  })
})
