import { describe, expect, it } from 'vitest'
import { Exit, Schema } from 'effect'
import { canManageTeams, CreateTeamPayload, RenameTeamPayload, teamMembershipRefusal } from './teams'

const createTeamSchema = {
  parse: Schema.decodeUnknownSync(CreateTeamPayload),
  safeParse: (input: unknown) => ({ success: Exit.isSuccess(Schema.decodeUnknownExit(CreateTeamPayload)(input)) })
}
const renameTeamSchema = { parse: Schema.decodeUnknownSync(RenameTeamPayload) }

describe('team rules', () => {
  it('lets owners and admins manage teams, not members', () => {
    expect(canManageTeams('owner')).toBe(true)
    expect(canManageTeams('admin')).toBe(true)
    expect(canManageTeams('member')).toBe(false)
  })

  it('lets anyone join or leave on their own, and only owners and admins move others', () => {
    expect(teamMembershipRefusal({ id: 'mia', role: 'member' }, 'mia')).toBeNull()
    expect(teamMembershipRefusal({ id: 'max', role: 'admin' }, 'mia')).toBeNull()
    expect(teamMembershipRefusal({ id: 'ana', role: 'owner' }, 'max')).toBeNull()
    expect(teamMembershipRefusal({ id: 'mia', role: 'member' }, 'max')).toBe('Only owners and admins can add or remove other people')
  })

  it('takes a name and a key of 1 to 5 letters, uppercased', () => {
    expect(createTeamSchema.parse({ name: ' Design ', key: 'des ' })).toEqual({ name: 'Design', key: 'DES' })
    for (const key of ['', 'TOOLONG', 'AB1', 'A-B', 'ÅB']) {
      expect(createTeamSchema.safeParse({ name: 'Design', key }).success, key).toBe(false)
    }
    expect(createTeamSchema.safeParse({ name: '  ', key: 'DES' }).success).toBe(false)
    expect(() => createTeamSchema.parse({ name: 'x'.repeat(61), key: 'DES' })).toThrow('Use at most 60 characters')
  })

  it('renames by name only', () => {
    expect(renameTeamSchema.parse({ name: 'Platform', key: 'X' })).toEqual({ name: 'Platform' })
  })
})
