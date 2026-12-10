import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '#layers/core/server/db/client'
import { createTestDb } from '#layers/core/server/db/testing'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace, getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { createIssueRepository } from '../infrastructure/issue-repository'
import { createIssue, getIssue, listTeamIssues, updateIssue } from './issues'
import type { IssueDeps } from './issues'

async function seedUser(db: Db, email: string) {
  const user = await createUserRepository(db).create({ id: crypto.randomUUID(), email, name: email, passwordHash: 'x' })
  return user!.id
}

describe('issue use-cases', () => {
  let deps: IssueDeps
  let ana: string
  let bob: string
  let states: { id: string, name: string }[]

  beforeEach(async () => {
    const db = await createTestDb()
    deps = { workspaces: createWorkspaceRepository(db), issues: createIssueRepository(db) }
    ana = await seedUser(db, 'ana@example.com')
    bob = await seedUser(db, 'bob@example.com')
    await createWorkspace(deps, ana, { name: 'Acme Rocket' }) // team AR
    await createWorkspace(deps, bob, { name: 'Bobco' })
    states = (await getWorkspaceShell(deps, ana, 'acme-rocket')).teams[0]!.states
  })

  const stateId = (name: string) => states.find(s => s.name === name)!.id

  it('numbers issues per team and defaults to the first workflow state', async () => {
    const first = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'First' })
    const second = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Second' })
    const other = await createIssue(deps, bob, 'bobco', 'BOB', { title: 'Elsewhere' })

    expect([first.identifier, second.identifier, other.identifier]).toEqual(['AR-1', 'AR-2', 'BOB-1'])
    expect(first).toMatchObject({ stateId: stateId('Backlog'), priority: 0, assigneeId: null, creatorId: ana })
  })

  it('lists a team’s issues', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    expect((await listTeamIssues(deps, ana, 'acme-rocket', 'AR')).map(i => i.title)).toEqual(['One'])
  })

  it('hides teams and issues from non-members as not found', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Secret' })

    await expect(listTeamIssues(deps, bob, 'acme-rocket', 'AR')).rejects.toMatchObject({ code: 'not_found' })
    await expect(createIssue(deps, bob, 'acme-rocket', 'AR', { title: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(getIssue(deps, bob, 'acme-rocket', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
    await expect(updateIssue(deps, bob, 'acme-rocket', 'AR-1', { priority: 1 })).rejects.toMatchObject({ code: 'not_found' })
    // Bob's own workspace cannot reach Ana's team either.
    await expect(getIssue(deps, bob, 'bobco', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('keeps same-key teams in different workspaces apart', async () => {
    await createWorkspace(deps, bob, { name: 'Acme Rover' }) // also team AR
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'Ana only' })

    await expect(getIssue(deps, bob, 'acme-rover', 'AR-1')).rejects.toMatchObject({ code: 'not_found' })
    expect(await listTeamIssues(deps, bob, 'acme-rover', 'AR')).toEqual([])
  })

  it('treats an absurdly long identifier as not found', async () => {
    await expect(getIssue(deps, ana, 'acme-rocket', `AR-${'9'.repeat(400)}`)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('gets an issue by identifier', async () => {
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    expect(await getIssue(deps, ana, 'acme-rocket', 'ar-1')).toMatchObject({ identifier: 'AR-1', title: 'One' })
    await expect(getIssue(deps, ana, 'acme-rocket', 'AR-9')).rejects.toMatchObject({ code: 'not_found' })
    await expect(getIssue(deps, ana, 'acme-rocket', 'nonsense')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('updates properties and bumps updatedAt', async () => {
    const created = await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    const updated = await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: stateId('Done'), priority: 1, assigneeId: ana, title: 'Renamed' })

    expect(updated).toMatchObject({ stateId: stateId('Done'), priority: 1, assigneeId: ana, title: 'Renamed' })
    expect(updated.updatedAt).toBeGreaterThanOrEqual(created.updatedAt)
  })

  it('rejects a state from another team', async () => {
    const bobState = (await getWorkspaceShell(deps, bob, 'bobco')).teams[0]!.states[0]!.id
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One' })

    await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', stateId: bobState })).rejects.toMatchObject({ code: 'invalid' })
    await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { stateId: bobState })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('only assigns team members', async () => {
    await expect(createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'x', assigneeId: bob })).rejects.toMatchObject({ code: 'invalid' })
    await createIssue(deps, ana, 'acme-rocket', 'AR', { title: 'One', assigneeId: ana })

    await expect(updateIssue(deps, ana, 'acme-rocket', 'AR-1', { assigneeId: bob })).rejects.toMatchObject({ code: 'invalid' })
    expect(await updateIssue(deps, ana, 'acme-rocket', 'AR-1', { assigneeId: null })).toMatchObject({ assigneeId: null })
  })
})
