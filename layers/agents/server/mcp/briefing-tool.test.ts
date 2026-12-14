import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { createAgentRepository } from '../infrastructure/agent-repository'
import { createAgent } from '../usecases/testing'
import { connectMcp } from './testing'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }

describe('MCP get_briefing (S1, S4)', () => {
  let app: App
  let client: Awaited<ReturnType<typeof connectMcp>>
  let identifier: string

  afterEach(() => app.dispose())

  beforeEach(async () => {
    const db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x', emailVerifiedAt: new Date() })
    const workspaces = createWorkspaceRepository(db)
    await createWorkspace({ workspaces }, 'ana', { name: 'Acme', slug: 'acme' })
    const { token } = await createAgent({ agents: createAgentRepository(db), workspaces, tokens: { tokens: createTokenRepository(db) } }, 'ana', 'acme', { name: 'Claude' })
    app = makeTestApp(db)
    await callApi(app, 'POST', '/api/workspaces/acme/projects', { body: { name: 'Launch' }, as: ana })
    const issue = await (await callApi(app, 'POST', '/api/workspaces/acme/teams/ACM/issues', { body: { title: 'Write the welcome email' }, as: ana })).json() as { identifier: string }
    identifier = issue.identifier
    client = await connectMcp(app.mcp, token)
  })

  it('briefs an issue by identifier and a project by name, as Markdown', async () => {
    const issue = await client.call('get_briefing', { issue: identifier.toLowerCase() })
    expect(issue.isError, issue.text).toBe(false)
    expect(issue.text).toContain(`# Briefing: ${identifier}`)
    expect(issue.text).not.toContain('complete_session')

    const project = await client.call('get_briefing', { project: 'launch' })
    expect(project.isError, project.text).toBe(false)
    expect(project.text).toContain('## Target: project Launch')
  })

  it('refuses both or neither target, an unknown project and an issue in the trash', async () => {
    expect((await client.call('get_briefing', {})).text).toContain('exactly one')
    expect((await client.call('get_briefing', { issue: identifier, project: 'Launch' })).isError).toBe(true)
    expect((await client.call('get_briefing', { project: 'Nope' })).isError).toBe(true)
    await callApi(app, 'DELETE', `/api/workspaces/acme/issues/${identifier}`, { as: ana })
    const trashed = await client.call('get_briefing', { issue: identifier })
    expect(trashed.isError).toBe(true)
    expect(trashed.text).toContain('in the trash')
  })
})
