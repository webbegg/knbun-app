import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { membershipTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { eq } from 'drizzle-orm'
import { INVITE_TTL_MS } from '../../shared/invites'
import { workspaceInvites } from '../db/schema'

// Parity with the old Nitro routes (layers/members/server/api/...): same paths, statuses,
// bodies and headers.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

let db: Database
let app: App
let workspaceId: string
/** What reached Mia's membership topic. */
let miaRevoked: number

beforeEach(async () => {
  db = await createTestDb()
  const verified = new Date()
  await db.insert(users).values([ana, mia, bob, eve].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: verified })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
  await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
  miaRevoked = 0
  bus.subscribe([membershipTopic(workspaceId, mia.id)], () => miaRevoked++)
})
afterEach(() => app.dispose())

const members = '/api/workspaces/acme/members'
const invites = '/api/workspaces/acme/invites'
const invite = async (email = 'bob@example.com', role?: string) =>
  (await (await callApi(app, 'POST', invites, { as: ana, body: role ? { email, role } : { email } })).json()) as { invite: { id: string }, token: string }

describe('members', () => {
  it('GET lists everyone to any member; outsiders get 404, anonymous 401', async () => {
    const response = await callApi(app, 'GET', members, { as: mia })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { id: 'ana', name: 'Ana', email: 'ana@example.com', kind: 'human', role: 'owner', joinedAt: expect.any(Number) },
      { id: 'mia', name: 'Mia', email: 'mia@example.com', kind: 'human', role: 'member', joinedAt: expect.any(Number) }
    ])
    const outsider = await callApi(app, 'GET', members, { as: bob })
    expect(outsider.status).toBe(404)
    expect(await outsider.json()).toMatchObject({ statusMessage: 'Workspace not found', data: { code: 'not_found' } })
    expect((await callApi(app, 'GET', members)).status).toBe(401)
  })

  it('PATCH changes a role and answers the member', async () => {
    const response = await callApi(app, 'PATCH', `${members}/mia`, { as: ana, body: { role: 'admin' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: 'mia', role: 'admin' })
  })

  it('PATCH answers a bad role with 400, a member with 403, the last owner with 409, a stranger with 404', async () => {
    const bad = await callApi(app, 'PATCH', `${members}/mia`, { as: ana, body: { role: 'boss' } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).data).toMatchObject({ code: 'invalid', issues: [{ path: ['role'] }] })

    const member = await callApi(app, 'PATCH', `${members}/ana`, { as: mia, body: { role: 'member' } })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only workspace owners and admins can change roles', data: { code: 'forbidden' } })

    const last = await callApi(app, 'PATCH', `${members}/ana`, { as: ana, body: { role: 'admin' } })
    expect(last.status).toBe(409)
    expect(await last.json()).toMatchObject({ statusMessage: 'A workspace needs at least one owner', data: { code: 'conflict' } })

    const stranger = await callApi(app, 'PATCH', `${members}/bob`, { as: ana, body: { role: 'admin' } })
    expect(stranger.status).toBe(404)
    expect(await stranger.json()).toMatchObject({ statusMessage: 'Member not found' })
  })

  it('DELETE removes (204, empty) and closes their live updates', async () => {
    const response = await callApi(app, 'DELETE', `${members}/mia`, { as: ana })
    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
    expect(miaRevoked).toBe(1)
    expect((await callApi(app, 'GET', members, { as: mia })).status).toBe(404)
  })

  it('DELETE refuses a member removing others (403) and the last owner leaving (409)', async () => {
    const member = await callApi(app, 'DELETE', `${members}/ana`, { as: mia })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only workspace owners and admins can remove people' })
    const last = await callApi(app, 'DELETE', `${members}/ana`, { as: ana })
    expect(last.status).toBe(409)
    expect(miaRevoked).toBe(0)
  })
})

describe('workspace invites', () => {
  it('POST creates: 201 with the invite and its link secret, email normalised, role member by default', async () => {
    const response = await callApi(app, 'POST', invites, { as: ana, body: { email: '  Bob@Example.com ' } })
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body).toEqual({
      invite: { id: expect.any(String), email: 'bob@example.com', role: 'member', invitedBy: 'Ana', createdAt: expect.any(Number), expiresAt: expect.any(Number) },
      token: expect.stringMatching(/^knbun_inv_[\w-]{43}$/)
    })
    expect(body.invite.expiresAt - body.invite.createdAt).toBe(INVITE_TTL_MS)
  })

  it('POST answers a bad body with 400, a member with 403, an existing member with 409', async () => {
    const bad = await callApi(app, 'POST', invites, { as: ana, body: { email: 'nope', role: 'owner' } })
    expect(bad.status).toBe(400)
    const badBody = await bad.json()
    expect(badBody).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(badBody.data.issues).toEqual(expect.arrayContaining([
      { path: ['email'], message: 'Enter a valid email address' },
      expect.objectContaining({ path: ['role'] })
    ]))

    const member = await callApi(app, 'POST', invites, { as: mia, body: { email: 'bob@example.com' } })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only workspace owners and admins can invite people' })

    const existing = await callApi(app, 'POST', invites, { as: ana, body: { email: 'mia@example.com' } })
    expect(existing.status).toBe(409)
    expect(await existing.json()).toMatchObject({ statusMessage: 'mia@example.com is already a member' })
  })

  it('checks the session, then the body, then access: anonymous bad body 401, outsider bad body 400', async () => {
    expect((await callApi(app, 'POST', invites, { body: { email: 'nope' } })).status).toBe(401)
    expect((await callApi(app, 'POST', invites, { as: bob, body: { email: 'nope' } })).status).toBe(400)
    expect((await callApi(app, 'PATCH', `${members}/mia`, { as: bob, body: { role: 'boss' } })).status).toBe(400)
  })

  it('GET lists pending invites without links; DELETE revokes (204, empty), then 404', async () => {
    const { invite: created } = await invite()
    const listed = await callApi(app, 'GET', invites, { as: ana })
    expect(listed.status).toBe(200)
    const body = await listed.json()
    expect(body).toEqual([expect.objectContaining({ id: created.id, email: 'bob@example.com' })])
    expect(Object.keys(body[0])).not.toContain('token')
    expect((await callApi(app, 'GET', invites, { as: mia })).status).toBe(403)

    const revoked = await callApi(app, 'DELETE', `${invites}/${created.id}`, { as: ana })
    expect(revoked.status).toBe(204)
    expect(await revoked.text()).toBe('')
    const again = await callApi(app, 'DELETE', `${invites}/${created.id}`, { as: ana })
    expect(again.status).toBe(404)
    expect(await again.json()).toMatchObject({ statusMessage: 'Invite not found' })
  })
})

describe('invite links', () => {
  it('GET previews to any signed-in holder, never cached', async () => {
    const { token } = await invite('bob@example.com', 'admin')
    const response = await callApi(app, 'GET', `/api/invites/${token}`, { as: eve })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      workspace: { name: 'Acme', slug: 'acme' },
      invitedBy: 'Ana',
      email: 'bob@example.com',
      role: 'admin',
      status: 'pending',
      forYou: false,
      verified: true,
      alreadyMember: false
    })
  })

  it('GET answers an unknown link with 404 (not cached either) and anonymous callers with 401', async () => {
    const missing = await callApi(app, 'GET', '/api/invites/garbage', { as: bob })
    expect(missing.status).toBe(404)
    expect(missing.headers.get('cache-control')).toBe('no-store')
    expect(await missing.json()).toMatchObject({ statusMessage: 'This invite link is not valid', data: { code: 'not_found' } })
    expect((await callApi(app, 'GET', '/api/invites/garbage')).status).toBe(401)
  })

  it('POST accept joins and answers where to go; someone else gets 403; a used link 409', async () => {
    const { token } = await invite()
    const other = await callApi(app, 'POST', `/api/invites/${token}/accept`, { as: eve })
    expect(other.status).toBe(403)
    expect(await other.json()).toMatchObject({ statusMessage: 'This invite is for bob@example.com. Log in with that email to accept it.' })

    const accepted = await callApi(app, 'POST', `/api/invites/${token}/accept`, { as: bob })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ slug: 'acme' })
    expect((await callApi(app, 'GET', members, { as: bob })).status).toBe(200)
    // Following the link again is harmless for someone who is in.
    expect((await callApi(app, 'POST', `/api/invites/${token}/accept`, { as: bob })).status).toBe(200)

    const revokedToken = (await invite('eve@example.com')).token
    const list = await (await callApi(app, 'GET', invites, { as: ana })).json() as { id: string }[]
    await callApi(app, 'DELETE', `${invites}/${list[0]!.id}`, { as: ana })
    const revoked = await callApi(app, 'POST', `/api/invites/${revokedToken}/accept`, { as: eve })
    expect(revoked.status).toBe(409)
    expect(await revoked.json()).toMatchObject({ statusMessage: 'This invite was revoked. Ask for a new one.', data: { code: 'conflict' } })
  })

  it('POST accept refuses an unverified account (403), an expired link (409) and a link someone else used (409)', async () => {
    const { token } = await invite()
    await db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, bob.id))
    const unverified = await callApi(app, 'POST', `/api/invites/${token}/accept`, { as: bob })
    expect(unverified.status).toBe(403)
    expect(await unverified.json()).toMatchObject({ statusMessage: 'Verify your email address first: we sent a link to bob@example.com.', data: { code: 'forbidden' } })

    const expiring = (await invite('eve@example.com')).token
    await db.update(workspaceInvites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(workspaceInvites.email, 'eve@example.com'))
    const expired = await callApi(app, 'POST', `/api/invites/${expiring}/accept`, { as: eve })
    expect(expired.status).toBe(409)
    expect(await expired.json()).toMatchObject({ statusMessage: 'This invite has expired. Ask for a new one.', data: { code: 'conflict' } })

    // Eve's own invite, used by Eve, then removed from the workspace: following it again is refused.
    const used = (await invite('eve@example.com')).token
    expect((await callApi(app, 'POST', `/api/invites/${used}/accept`, { as: eve })).status).toBe(200)
    await callApi(app, 'DELETE', `${members}/eve`, { as: ana })
    const again = await callApi(app, 'POST', `/api/invites/${used}/accept`, { as: eve })
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ statusMessage: 'This invite has already been used', data: { code: 'conflict' } })
  })

  it('needs a session on every remaining endpoint (401)', async () => {
    const anonymous = await Promise.all([
      callApi(app, 'PATCH', `${members}/mia`, { body: { role: 'admin' } }),
      callApi(app, 'DELETE', `${members}/mia`),
      callApi(app, 'GET', invites),
      callApi(app, 'POST', invites, { body: { email: 'bob@example.com' } }),
      callApi(app, 'DELETE', `${invites}/x`),
      callApi(app, 'POST', '/api/invites/x/accept')
    ])
    expect(anonymous.map(r => r.status)).toEqual([401, 401, 401, 401, 401, 401])
  })
})
