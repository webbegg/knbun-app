import { describe, expect, it } from 'vitest'
import { Exit, Schema } from 'effect'
import { CreateWorkspacePayload, DEFAULT_WORKFLOW_STATES, deriveTeamKey, isReservedSlug, slugify, workspaceFormSchema } from './domain'

const decode = Schema.decodeUnknownExit(CreateWorkspacePayload)

describe('slugify', () => {
  it('lowercases, strips accents and joins words with dashes', () => {
    expect(slugify('  Acmé Rocket Co. ')).toBe('acme-rocket-co')
  })

  it('caps the length at 32 characters without a trailing dash', () => {
    const slug = slugify('a'.repeat(31) + ' bcd')
    expect(slug.length).toBeLessThanOrEqual(32)
    expect(slug.endsWith('-')).toBe(false)
  })
})

describe('deriveTeamKey', () => {
  it('uses initials for multi-word names', () => {
    expect(deriveTeamKey('Product Design Team')).toBe('PDT')
  })

  it('uses the first three letters for single words', () => {
    expect(deriveTeamKey('engineering')).toBe('ENG')
  })

  it('falls back to TEAM when the name has no letters', () => {
    expect(deriveTeamKey('123 !!')).toBe('TEAM')
  })
})

describe('isReservedSlug', () => {
  it('blocks slugs that collide with app routes', () => {
    expect(isReservedSlug('login')).toBe(true)
    expect(isReservedSlug('api')).toBe(true)
    expect(isReservedSlug('acme')).toBe(false)
  })
})

describe('CreateWorkspacePayload', () => {
  it('derives the slug from the name when none is given', () => {
    expect(Schema.decodeUnknownSync(CreateWorkspacePayload)({ name: 'Acme Inc' })).toEqual({ name: 'Acme Inc', slug: 'acme-inc' })
  })

  it('trims the name', () => {
    expect(Schema.decodeUnknownSync(CreateWorkspacePayload)({ name: '  Acme ', slug: 'acme' })).toEqual({ name: 'Acme', slug: 'acme' })
  })

  it('rejects reserved slugs', () => {
    expect(Exit.isFailure(decode({ name: 'x', slug: 'settings' }))).toBe(true)
  })

  it('rejects malformed slugs', () => {
    expect(Exit.isFailure(decode({ name: 'x', slug: 'Bad Slug' }))).toBe(true)
  })

  it('rejects a name with no usable slug', () => {
    expect(Exit.isFailure(decode({ name: '!!' }))).toBe(true)
  })
})

describe('workspaceFormSchema', () => {
  const validate = (value: unknown) => workspaceFormSchema['~standard'].validate(value) as Awaited<ReturnType<typeof workspaceFormSchema['~standard']['validate']>>

  it('accepts the fields as the user typed them', () => {
    expect(validate({ name: 'Acme', slug: 'acme' })).toEqual({ value: { name: 'Acme', slug: 'acme' } })
  })

  it('reports each bad field by name, with its message', () => {
    const result = validate({ name: ' ', slug: 'login' })
    expect(result.issues?.map(i => [i.path?.map(String), i.message])).toEqual([
      [['name'], 'Enter a workspace name'],
      [['slug'], 'This URL is reserved']
    ])
  })
})

describe('DEFAULT_WORKFLOW_STATES', () => {
  it('covers every workflow category in board order', () => {
    expect(DEFAULT_WORKFLOW_STATES.map(s => s.type)).toEqual([
      'backlog', 'unstarted', 'started', 'started', 'completed', 'canceled'
    ])
  })
})
