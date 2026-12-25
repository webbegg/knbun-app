import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Exit } from 'effect'
import { createTestDb } from '#layers/core/server/db/testing'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/testing'
import { newCard } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import { briefingFor } from './briefing'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

describe('briefingFor (S1)', () => {
  let app: App
  let projectId: string

  const post = async (path: string, body: Record<string, unknown>) => {
    const response = await callApi(app, 'POST', `/api/workspaces/acme${path}`, { body, as: ana })
    expect(response.status, await response.clone().text()).toBeLessThan(300)
    return response.json() as Promise<Record<string, unknown> & { id: string, identifier: string }>
  }
  const brief = (userId: string, target: Parameters<typeof briefingFor>[2]) => app.runtime.runPromise(briefingFor(userId, 'acme', target))

  afterEach(() => app.dispose())

  beforeEach(async () => {
    const db = await createTestDb()
    await db.insert(users).values([
      { ...ana, passwordHash: 'x', emailVerifiedAt: new Date() },
      { ...eve, passwordHash: 'x', emailVerifiedAt: new Date() }
    ])
    const workspaces = createWorkspaceRepository(db)
    await createWorkspace({ workspaces }, 'ana', { name: 'Acme', slug: 'acme' })
    await createWorkspace({ workspaces }, 'eve', { name: 'Evil', slug: 'evil' })
    app = makeTestApp(db)
    projectId = (await post('/projects', { name: 'Launch' })).id
    await callApi(app, 'PATCH', `/api/workspaces/acme/projects/${projectId}`, { body: { repoUrl: 'git@github.com:acme/launch.git', description: 'Get the beta out.' }, as: ana })
    await post('/docs', { title: 'How we write', kind: 'guidance', body: 'secret body text' })
    await post('/docs', { title: 'Launch rules', kind: 'guidance', projectId })
    await post('/docs', { title: 'Email spec', kind: 'spec', projectId, body: 'spec body text' })
    await post('/docs', { title: 'Workspace handbook', kind: 'note' })
  })

  it('gathers a sub-issue in a project: parents, sub-issues, project, guidance and project documents', async () => {
    const top = await post('/teams/ACM/issues', { title: 'Launch the beta' })
    const mid = await post('/teams/ACM/issues', { title: 'Ship onboarding', parentId: top.id })
    const leaf = await post('/teams/ACM/issues', { title: 'Write the welcome email', parentId: mid.id, projectId, description: 'Send it on signup.' })
    await post('/teams/ACM/issues', { title: 'Pick a sender', parentId: leaf.id })
    await post(`/issues/${leaf.identifier}/comments`, { body: 'a comment nobody should see' })

    const text = await brief('ana', { issue: leaf.identifier.toLowerCase() })

    expect(text).toContain(`# Briefing: ${leaf.identifier}`)
    expect(text).toContain(`- ${top.identifier} Launch the beta\n- ${mid.identifier} Ship onboarding`)
    expect(text).toContain('Pick a sender')
    expect(text).toContain('Send it on signup.')
    expect(text).toContain('- Repository: git@github.com:acme/launch.git')
    expect(text.indexOf('How we write')).toBeLessThan(text.indexOf('Launch rules'))
    expect(text).toContain('Email spec')
    expect(text).not.toContain('Workspace handbook')
    expect(text).not.toContain('secret body text')
    expect(text).not.toContain('spec body text')
    expect(text).not.toContain('a comment nobody should see')
  })

  it('gives a project-less issue workspace guidance and workspace documents, no project', async () => {
    const issue = await post('/teams/ACM/issues', { title: 'Tidy up' })
    const text = await brief('ana', { issue: issue.identifier })
    expect(text).toContain('How we write')
    expect(text).toContain('Workspace handbook')
    expect(text).not.toContain('Launch rules')
    expect(text).not.toContain('## Project')
  })

  it('gathers a project target', async () => {
    await callApi(app, 'POST', `/api/workspaces/acme/projects/${projectId}/updates`, { body: { health: 'at_risk', body: 'Email provider is late.' }, as: ana })
    const text = await brief('ana', { projectId })
    expect(text).toContain('## Target: project Launch')
    expect(text).toContain('Get the beta out.')
    expect(text).toContain('Latest update (At risk)')
    expect(text).toContain('Email provider is late.')
    expect(text).toContain('Launch rules')
  })

  it('lists the project\'s boards and the boards referencing the issue, live ones only (phase 2 S7)', async () => {
    const issue = await post('/teams/ACM/issues', { title: 'Write the welcome email', projectId })
    const launchBoard = await post('/boards', { title: 'Launch board', projectId })
    await post('/boards', { title: 'Workspace brain' })
    const brain = await post('/boards', { title: 'Brain' })
    const trashedHome = await post('/boards', { title: 'Old board' })
    const inner = newCard('board', { boardId: trashedHome.id as CardId, content: { title: 'Gone inner', icon: null } })
    await post('/boards/ops', { ops: [
      { _tag: 'create', card: newCard('ref', { boardId: brain.id as CardId, content: { kind: 'issue', targetId: issue.id } }) },
      { _tag: 'create', card: inner },
      { _tag: 'create', card: newCard('ref', { boardId: inner.id, content: { kind: 'issue', targetId: issue.id } }) }
    ] })
    await post('/boards/ops', { ops: [{ _tag: 'delete', id: inner.id, rev: 1 }] })

    const text = await brief('ana', { issue: issue.identifier })
    expect(text).toContain('## Boards')
    expect(text).toContain(`- Launch board (id: ${launchBoard.id})`)
    expect(text).not.toContain('Workspace brain')
    expect(text).toContain(`- Brain (id: ${brain.id})`)
    expect(text).not.toContain('Gone inner')
  })

  it('gives a project-less issue the workspace-level boards', async () => {
    const issue = await post('/teams/ACM/issues', { title: 'Tidy up' })
    await post('/boards', { title: 'Launch board', projectId })
    await post('/boards', { title: 'Workspace brain' })
    const text = await brief('ana', { issue: issue.identifier })
    expect(text).toContain('Workspace brain')
    expect(text).not.toContain('Launch board')
  })

  it('names the session tools when given a session', async () => {
    const issue = await post('/teams/ACM/issues', { title: 'Tidy up' })
    expect(await app.runtime.runPromise(briefingFor('ana', 'acme', { issue: issue.identifier }, { sessionId: 'sess-1' }))).toContain('complete_session')
  })

  it('is not found for a non-member, an unknown issue, and an issue in the trash', async () => {
    const issue = await post('/teams/ACM/issues', { title: 'Tidy up' })
    const failure = async (userId: string, target: Parameters<typeof briefingFor>[2]) => {
      const exit = await app.runtime.runPromiseExit(briefingFor(userId, 'acme', target))
      expect(Exit.isFailure(exit)).toBe(true)
      return JSON.stringify(exit)
    }
    expect(await failure('eve', { issue: issue.identifier })).toContain('NotFound')
    expect(await failure('eve', { projectId })).toContain('NotFound')
    expect(await failure('ana', { issue: 'ACM-999' })).toContain('NotFound')
    await callApi(app, 'DELETE', `/api/workspaces/acme/issues/${issue.identifier}`, { as: ana })
    expect(await failure('ana', { issue: issue.identifier })).toContain('in the trash')
  })
})
