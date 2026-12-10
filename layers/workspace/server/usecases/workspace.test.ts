import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '#layers/core/server/db/client'
import { createTestDb } from '#layers/core/server/db/testing'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createWorkspaceRepository } from '../infrastructure/workspace-repository'
import { createWorkspace, getWorkspaceShell, listMyWorkspaces } from './workspace'

async function seedUser(db: Db, email: string) {
  const user = await createUserRepository(db).create({ id: crypto.randomUUID(), email, name: email, passwordHash: 'x' })
  return user!.id
}

describe('workspace use-cases', () => {
  let db: Db
  let deps: Parameters<typeof createWorkspace>[0]
  let ana: string
  let bob: string

  beforeEach(async () => {
    db = await createTestDb()
    deps = { workspaces: createWorkspaceRepository(db) }
    ana = await seedUser(db, 'ana@example.com')
    bob = await seedUser(db, 'bob@example.com')
  })

  it('creates a workspace with the creator as owner of a default team', async () => {
    const created = await createWorkspace(deps, ana, { name: 'Acme Rocket' })

    expect(created.workspace).toMatchObject({ name: 'Acme Rocket', slug: 'acme-rocket' })
    const shell = await getWorkspaceShell(deps, ana, 'acme-rocket')
    expect(shell.role).toBe('owner')
    expect(shell.teams).toHaveLength(1)
    expect(shell.teams[0]).toMatchObject({ name: 'Acme Rocket', key: 'AR', memberIds: [ana] })
    expect(shell.members).toEqual([{ id: ana, name: 'ana@example.com', kind: 'human' }])
  })

  it('seeds the default workflow states in board order', async () => {
    await createWorkspace(deps, ana, { name: 'Acme' })

    const { teams } = await getWorkspaceShell(deps, ana, 'acme')
    expect(teams[0]!.states.map(s => s.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled'])
  })

  it('rejects a slug that is already taken', async () => {
    await createWorkspace(deps, ana, { name: 'Acme' })

    await expect(createWorkspace(deps, bob, { name: 'Other', slug: 'acme' }))
      .rejects.toMatchObject({ code: 'conflict' })
  })

  it('leaves no partial membership behind when creation fails', async () => {
    await createWorkspace(deps, ana, { name: 'Acme' })
    await createWorkspace(deps, bob, { name: 'Other', slug: 'acme' }).catch(() => {})

    expect(await listMyWorkspaces(deps, bob)).toEqual([])
    expect((await getWorkspaceShell(deps, ana, 'acme')).teams).toHaveLength(1)
  })

  it('lists only the workspaces the user belongs to', async () => {
    await createWorkspace(deps, ana, { name: 'Acme' })
    await createWorkspace(deps, bob, { name: 'Bobco' })

    expect((await listMyWorkspaces(deps, ana)).map(w => w.slug)).toEqual(['acme'])
  })

  it('hides workspaces from non-members as not found', async () => {
    await createWorkspace(deps, ana, { name: 'Acme' })

    await expect(getWorkspaceShell(deps, bob, 'acme')).rejects.toMatchObject({ code: 'not_found' })
    await expect(getWorkspaceShell(deps, bob, 'missing')).rejects.toMatchObject({ code: 'not_found' })
  })
})
