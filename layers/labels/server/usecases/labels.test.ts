import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { teams, workflowStates, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace, getWorkspaceShell } from '#layers/workspace/server/usecases/facades'
import { issueLabels, issues } from '#layers/issues/server/db/schema'
import { createLabelRepository } from '../infrastructure/label-repository'
import { createLabel, deleteLabel, listLabels, updateLabel } from './facades'
import type { LabelDeps } from './facades'

describe('labels', () => {
  let db: Db
  let deps: LabelDeps
  let workspaceId: string
  let published: Array<{ workspaceId: string, issues: boolean }>

  beforeEach(async () => {
    db = await createTestDb()
    published = []
    deps = {
      labels: createLabelRepository(db),
      workspaces: createWorkspaceRepository(db),
      events: { publish: (workspaceId, change) => published.push({ workspaceId, ...change }) }
    }
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x' },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x' }
    ])
    const { workspace } = await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'ana', { name: 'Acme', slug: 'acme' })
    workspaceId = workspace.id
    await createWorkspace({ workspaces: createWorkspaceRepository(db) }, 'eve', { name: 'Evil', slug: 'evil' })
    await db.insert(workspaceMembers).values({ workspaceId, userId: 'mia', role: 'member' })
  })

  it('lets any member create labels, listed by name with how many issues use them', async () => {
    await createLabel(deps, 'mia', 'acme', { name: 'Frontend', color: '#4ea7fc' })
    const bug = await createLabel(deps, 'ana', 'acme', { name: '  Bug ', color: '#eb5757' })

    expect(bug).toMatchObject({ name: 'Bug', color: '#eb5757', issueCount: 0 })
    expect((await listLabels(deps, 'mia', 'acme')).map(l => l.name)).toEqual(['Bug', 'Frontend'])
  })

  it('puts the labels in the workspace shell', async () => {
    const bug = await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })

    const shell = await getWorkspaceShell({ workspaces: createWorkspaceRepository(db) }, 'mia', 'acme')
    expect(shell.labels).toEqual([{ id: bug.id, name: 'Bug', color: '#eb5757' }])
  })

  it('refuses a name already used in the workspace, whatever its case', async () => {
    await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })
    const feature = await createLabel(deps, 'ana', 'acme', { name: 'Feature', color: '#bb87fc' })

    await expect(createLabel(deps, 'ana', 'acme', { name: 'bug', color: '#4ea7fc' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateLabel(deps, 'ana', 'acme', feature.id, { name: 'BUG' })).rejects.toMatchObject({ code: 'conflict' })
    // Another workspace may use the same name.
    await expect(createLabel(deps, 'eve', 'evil', { name: 'Bug', color: '#eb5757' })).resolves.toMatchObject({ name: 'Bug' })
  })

  it('refuses a name that differs only by non-ASCII case or Unicode spelling', async () => {
    await createLabel(deps, 'ana', 'acme', { name: 'Équipe', color: '#eb5757' })
    const bug = await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })

    await expect(createLabel(deps, 'ana', 'acme', { name: 'équipe', color: '#4ea7fc' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(createLabel(deps, 'ana', 'acme', { name: 'équipe', color: '#4ea7fc' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateLabel(deps, 'ana', 'acme', bug.id, { name: 'ÉQUIPE' })).rejects.toMatchObject({ code: 'conflict' })
    // Renaming a label to another case of its own name is fine.
    await expect(updateLabel(deps, 'ana', 'acme', bug.id, { name: 'BUG' })).resolves.toMatchObject({ name: 'BUG' })
    await expect(createLabel(deps, 'ana', 'acme', { name: 'bug', color: '#4ea7fc' })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('caps how many labels a workspace can have', async () => {
    const capped = { ...deps, maxLabels: 2 }
    await createLabel(capped, 'mia', 'acme', { name: 'One', color: '#eb5757' })
    await createLabel(capped, 'mia', 'acme', { name: 'Two', color: '#eb5757' })

    await expect(createLabel(capped, 'mia', 'acme', { name: 'Three', color: '#eb5757' })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('2 labels') })
  })

  it('keeps the cap when creates race', async () => {
    const capped = { ...deps, maxLabels: 2 }
    await createLabel(capped, 'mia', 'acme', { name: 'One', color: '#eb5757' })

    const results = await Promise.allSettled(['A', 'B', 'C'].map(name => createLabel(capped, 'mia', 'acme', { name, color: '#eb5757' })))

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(await listLabels(deps, 'mia', 'acme')).toHaveLength(2)
  })

  it('rejects colors that are not hex', async () => {
    await expect(createLabel(deps, 'ana', 'acme', { name: 'Bug', color: 'red; background:url(x)' })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('lets any member rename and recolor a label', async () => {
    const bug = await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })

    expect(await updateLabel(deps, 'mia', 'acme', bug.id, { name: 'Defect', color: '#f2994a' }))
      .toMatchObject({ id: bug.id, name: 'Defect', color: '#f2994a' })
  })

  it('lets only owners and admins delete a label, which takes it off every issue', async () => {
    const bug = await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })
    const [team] = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId))
    const [state] = await db.select().from(workflowStates).where(eq(workflowStates.teamId, team!.id)).limit(1)
    await db.insert(issues).values({ id: 'i1', teamId: team!.id, number: 1, title: 'x', stateId: state!.id, creatorId: 'ana' })
    await db.insert(issueLabels).values({ issueId: 'i1', labelId: bug.id })
    expect((await listLabels(deps, 'ana', 'acme'))[0]!.issueCount).toBe(1)

    await expect(deleteLabel(deps, 'mia', 'acme', bug.id)).rejects.toMatchObject({ code: 'forbidden' })
    await deleteLabel(deps, 'ana', 'acme', bug.id)

    expect(await listLabels(deps, 'ana', 'acme')).toEqual([])
    expect(await db.select().from(issueLabels)).toEqual([])
  })

  it('tells the workspace\'s open apps about every change; deleting changes issues too', async () => {
    const bug = await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })
    await updateLabel(deps, 'mia', 'acme', bug.id, { color: '#f2994a' })
    await expect(createLabel(deps, 'ana', 'acme', { name: 'bug', color: '#eb5757' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(deleteLabel(deps, 'mia', 'acme', bug.id)).rejects.toMatchObject({ code: 'forbidden' })
    await deleteLabel(deps, 'ana', 'acme', bug.id)

    // Failed attempts publish nothing.
    expect(published).toEqual([
      { workspaceId, issues: false },
      { workspaceId, issues: false },
      { workspaceId, issues: true }
    ])
  })

  it('hides workspaces and their labels from outsiders', async () => {
    const bug = await createLabel(deps, 'ana', 'acme', { name: 'Bug', color: '#eb5757' })

    await expect(listLabels(deps, 'eve', 'acme')).rejects.toMatchObject({ code: 'not_found' })
    await expect(createLabel(deps, 'eve', 'acme', { name: 'X', color: '#eb5757' })).rejects.toMatchObject({ code: 'not_found' })
    // A label id from another workspace is not found, even for a member there.
    await expect(updateLabel(deps, 'eve', 'evil', bug.id, { name: 'Mine' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteLabel(deps, 'eve', 'evil', bug.id)).rejects.toMatchObject({ code: 'not_found' })
  })
})
