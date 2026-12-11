import { describe, expect, it } from 'vitest'
import { removalRefusal, roleChangeRefusal } from './members'

const owner = { id: 'ana', role: 'owner' as const }
const admin = { id: 'max', role: 'admin' as const }
const member = { id: 'mia', role: 'member' as const }
const person = (id: string, role: 'owner' | 'admin' | 'member') => ({ id, role, kind: 'human' as const })
const agent = { id: 'bot', role: 'member' as const, kind: 'agent' as const }

describe('roleChangeRefusal', () => {
  it('lets owners give anyone any role', () => {
    expect(roleChangeRefusal(owner, person('max', 'admin'), 'owner')).toBeUndefined()
    expect(roleChangeRefusal(owner, person('zoe', 'owner'), 'member')).toBeUndefined()
  })

  it('lets admins move people between admin and member, but not touch owners', () => {
    expect(roleChangeRefusal(admin, person('mia', 'member'), 'admin')).toBeUndefined()
    expect(roleChangeRefusal(admin, person('max', 'admin'), 'member')).toBeUndefined()
    expect(roleChangeRefusal(admin, person('mia', 'member'), 'owner')).toBe('Only owners can change who is an owner')
    expect(roleChangeRefusal(admin, person('ana', 'owner'), 'admin')).toBe('Only owners can change who is an owner')
  })

  it('refuses members and any change to an agent', () => {
    expect(roleChangeRefusal(member, person('max', 'admin'), 'member')).toBe('Only workspace owners and admins can change roles')
    expect(roleChangeRefusal(owner, agent, 'admin')).toBe('Agents are managed on the agents page')
  })
})

describe('removalRefusal', () => {
  it('lets anyone leave', () => {
    expect(removalRefusal(member, person('mia', 'member'))).toBeUndefined()
    expect(removalRefusal(owner, person('ana', 'owner'))).toBeUndefined()
  })

  it('lets owners remove anyone and admins remove non-owners', () => {
    expect(removalRefusal(owner, person('zoe', 'owner'))).toBeUndefined()
    expect(removalRefusal(admin, person('mia', 'member'))).toBeUndefined()
    expect(removalRefusal(admin, person('ana', 'owner'))).toBe('Only owners can remove an owner')
  })

  it('refuses members removing others, and removing agents here', () => {
    expect(removalRefusal(member, person('max', 'admin'))).toBe('Only workspace owners and admins can remove people')
    expect(removalRefusal(owner, agent)).toBe('Agents are managed on the agents page')
  })
})
