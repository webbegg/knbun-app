import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { users } from '#layers/auth/server/db/schema'
import { teams, workspaceMembers } from '#layers/workspace/server/db/schema'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'
import { createWorkspace } from '#layers/workspace/server/usecases/facades'
import { INVITE_TTL_MS } from '../../shared/invites'
import { workspaceInvites } from '../db/schema'
import { createInviteRepository } from '../infrastructure/invite-repository'
import { acceptInvite, createInvite, listInvites, previewInvite, revokeInvite } from './facades'
import type { InviteDeps } from './facades'
import { hashSecret as hashOf } from '#layers/auth/server/domain/secrets'

describe('invites', () => {
  let db: Db
  let deps: InviteDeps
  let clock: number
  let workspaceId: string
  const workspaces = () => createWorkspaceRepository(db)

  beforeEach(async () => {
    db = await createTestDb()
    clock = Date.UTC(2026, 11, 11)
    deps = { invites: createInviteRepository(db), workspaces: workspaces(), now: () => clock }
    const verified = new Date(clock)
    await db.insert(users).values([
      { id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x', emailVerifiedAt: verified },
      { id: 'mia', email: 'mia@example.com', name: 'Mia', passwordHash: 'x', emailVerifiedAt: verified },
      { id: 'bob', email: 'bob@example.com', name: 'Bob', passwordHash: 'x', emailVerifiedAt: verified },
      { id: 'eve', email: 'eve@example.com', name: 'Eve', passwordHash: 'x', emailVerifiedAt: verified },
      { id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: '', kind: 'agent' }
    ])
    const { workspace } = await createWorkspace({ workspaces: workspaces() }, 'ana', { name: 'Acme', slug: 'acme' })
    workspaceId = workspace.id
    await db.insert(teams).values({ id: 'ops', workspaceId, name: 'Ops', key: 'OPS' })
    await db.insert(workspaceMembers).values({ workspaceId, userId: 'mia', role: 'member' })
  })

  describe('createInvite', () => {
    it('returns a single-use link secret and lists the invite as pending', async () => {
      const { invite, token } = await createInvite(deps, 'ana', 'acme', { email: '  Bob@Example.com ', role: 'admin' })

      expect(token).toMatch(/^knbun_inv_[\w-]{43}$/)
      expect(invite).toEqual({ id: expect.any(String), email: 'bob@example.com', role: 'admin', invitedBy: 'Ana', createdAt: clock, expiresAt: clock + INVITE_TTL_MS })
      expect(await listInvites(deps, 'ana', 'acme')).toEqual([invite])
    })

    it('stores only a hash of the secret', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      const [row] = await db.select().from(workspaceInvites)
      expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/)
      expect(JSON.stringify(row)).not.toContain(token.slice(10))
    })

    it('replaces an earlier pending invite to the same email', async () => {
      const first = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })
      const second = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com', role: 'admin' })

      expect((await listInvites(deps, 'ana', 'acme')).map(i => i.id)).toEqual([second.invite.id])
      await expect(acceptInvite(deps, 'bob', first.token)).rejects.toMatchObject({ code: 'conflict' })
    })

    it('refuses to invite someone who is already a member', async () => {
      await expect(createInvite(deps, 'ana', 'acme', { email: 'MIA@example.com' }))
        .rejects.toMatchObject({ code: 'conflict', message: 'mia@example.com is already a member' })
    })

    it('is for owners and admins only, and hides the workspace from outsiders', async () => {
      await expect(createInvite(deps, 'mia', 'acme', { email: 'bob@example.com' })).rejects.toMatchObject({ code: 'forbidden' })
      await expect(createInvite(deps, 'bob', 'acme', { email: 'eve@example.com' })).rejects.toMatchObject({ code: 'not_found' })
      await expect(listInvites(deps, 'mia', 'acme')).rejects.toMatchObject({ code: 'forbidden' })
    })

    it('rejects an invalid email or an owner role', async () => {
      await expect(createInvite(deps, 'ana', 'acme', { email: 'not an email' })).rejects.toMatchObject({ code: 'invalid' })
      await expect(createInvite(deps, 'ana', 'acme', { email: 'bob@example.com', role: 'owner' as never })).rejects.toMatchObject({ code: 'invalid' })
      // Bad input is refused before access: even an outsider gets invalid, not not_found.
      await expect(createInvite(deps, 'eve', 'acme', { email: 'not an email' })).rejects.toMatchObject({ code: 'invalid' })
    })
  })

  describe('acceptInvite', () => {
    it('adds the invited account to the workspace, with the role, and to every team', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com', role: 'admin' })

      expect(await acceptInvite(deps, 'bob', token)).toEqual({ slug: 'acme' })

      expect((await workspaces().findMembership('acme', 'bob'))?.role).toBe('admin')
      expect((await workspaces().listTeamsWithStates(workspaceId, 'bob')).map(t => t.key).sort()).toEqual(['ACM', 'OPS'])
      expect(await listInvites(deps, 'ana', 'acme')).toEqual([])
    })

    it('skips archived teams', async () => {
      await db.update(teams).set({ archivedAt: new Date(clock) }).where(eq(teams.id, 'ops'))
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      await acceptInvite(deps, 'bob', token)

      expect((await workspaces().listTeamsWithStates(workspaceId, 'bob')).map(t => t.key)).toEqual(['ACM'])
    })

    it('works only once', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })
      await acceptInvite(deps, 'bob', token)

      // The same person following the link again just lands in the workspace.
      expect(await acceptInvite(deps, 'bob', token)).toEqual({ slug: 'acme' })
      await expect(acceptInvite(deps, 'eve', token)).rejects.toMatchObject({ code: 'forbidden' })
    })

    it('lets only one of two simultaneous accepts claim the invite', async () => {
      const { invite } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      const results = await Promise.all([deps.invites.accept(invite.id, 'bob', clock), deps.invites.accept(invite.id, 'bob', clock + 1)])

      expect(results.filter(Boolean)).toHaveLength(1)
    })

    it('lets a double-submitted accept by the invitee land in the workspace', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      // The second request read the invite while it was still pending, then lost the claim.
      const invites = deps.invites
      const stale = await invites.findByTokenHash(await hashOf(token))
      await acceptInvite(deps, 'bob', token)
      const racing = { ...deps, invites: { ...invites, findByTokenHash: async () => stale } }

      expect(await acceptInvite(racing, 'bob', token)).toEqual({ slug: 'acme' })
    })

    it('refuses a different account, naming the invited email', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      await expect(acceptInvite(deps, 'eve', token)).rejects.toMatchObject({ code: 'forbidden', message: expect.stringContaining('bob@example.com') })
      expect(await workspaces().findMembership('acme', 'eve')).toBeUndefined()
    })

    it('asks the invitee to verify their email first', async () => {
      // Holding the link and signing up with its address is not enough: they must own the address.
      await db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, 'bob'))
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      await expect(acceptInvite(deps, 'bob', token)).rejects.toMatchObject({ code: 'forbidden', message: expect.stringContaining('Verify your email') })
      expect(await workspaces().findMembership('acme', 'bob')).toBeUndefined()
      expect(await previewInvite(deps, 'bob', token)).toMatchObject({ forYou: true, verified: false })
    })

    it('refuses an agent account', async () => {
      await db.update(users).set({ email: 'agent@example.com' }).where(eq(users.id, 'bot'))
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'agent@example.com' })

      await expect(acceptInvite(deps, 'bot', token)).rejects.toMatchObject({ code: 'forbidden' })
    })

    it('refuses an expired invite', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })
      clock += INVITE_TTL_MS

      await expect(acceptInvite(deps, 'bob', token)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('expired') })
      expect(await workspaces().findMembership('acme', 'bob')).toBeUndefined()
    })

    it('refuses a revoked invite', async () => {
      const { invite, token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })
      await revokeInvite(deps, 'ana', 'acme', invite.id)

      await expect(acceptInvite(deps, 'bob', token)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('revoked') })
    })

    it('treats an unknown or malformed link as not found', async () => {
      await expect(acceptInvite(deps, 'bob', 'knbun_inv_' + 'a'.repeat(43))).rejects.toMatchObject({ code: 'not_found' })
      await expect(acceptInvite(deps, 'bob', 'garbage')).rejects.toMatchObject({ code: 'not_found' })
    })

    it('keeps the role of someone who is already a member', async () => {
      await db.insert(users).values({ id: 'zoe', email: 'zoe@example.com', name: 'Zoe', passwordHash: 'x', emailVerifiedAt: new Date(clock) })
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'zoe@example.com', role: 'admin' })
      await db.insert(workspaceMembers).values({ workspaceId, userId: 'zoe', role: 'member' })

      expect(await acceptInvite(deps, 'zoe', token)).toEqual({ slug: 'acme' })
      expect((await workspaces().findMembership('acme', 'zoe'))?.role).toBe('member')
    })
  })

  describe('previewInvite', () => {
    it('describes the invite to the person holding the link', async () => {
      const { token } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      expect(await previewInvite(deps, 'bob', token)).toEqual({
        workspace: { name: 'Acme', slug: 'acme' },
        invitedBy: 'Ana',
        email: 'bob@example.com',
        role: 'member',
        status: 'pending',
        forYou: true,
        verified: true,
        alreadyMember: false
      })
      expect(await previewInvite(deps, 'eve', token)).toMatchObject({ forYou: false })
    })

    it('reports expired, revoked and accepted invites', async () => {
      const a = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })
      await acceptInvite(deps, 'bob', a.token)
      expect(await previewInvite(deps, 'bob', a.token)).toMatchObject({ status: 'accepted', alreadyMember: true })

      const r = await createInvite(deps, 'ana', 'acme', { email: 'eve@example.com' })
      await revokeInvite(deps, 'ana', 'acme', r.invite.id)
      expect((await previewInvite(deps, 'eve', r.token)).status).toBe('revoked')

      const e = await createInvite(deps, 'ana', 'acme', { email: 'new@example.com' })
      clock += INVITE_TTL_MS
      expect((await previewInvite(deps, 'eve', e.token)).status).toBe('expired')
    })
  })

  describe('revokeInvite', () => {
    it('is for managers of that workspace, and only for open invites', async () => {
      const { invite } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })

      await expect(revokeInvite(deps, 'mia', 'acme', invite.id)).rejects.toMatchObject({ code: 'forbidden' })
      await revokeInvite(deps, 'ana', 'acme', invite.id)
      await expect(revokeInvite(deps, 'ana', 'acme', invite.id)).rejects.toMatchObject({ code: 'not_found' })
    })

    it('cannot touch another workspace\'s invite', async () => {
      const { invite } = await createInvite(deps, 'ana', 'acme', { email: 'bob@example.com' })
      await createWorkspace({ workspaces: workspaces() }, 'eve', { name: 'Evil', slug: 'evil' })

      await expect(revokeInvite(deps, 'eve', 'evil', invite.id)).rejects.toMatchObject({ code: 'not_found' })
      expect(await listInvites(deps, 'ana', 'acme')).toHaveLength(1)
    })
  })
})
