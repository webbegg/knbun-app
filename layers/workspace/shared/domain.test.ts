import { describe, expect, it } from 'vitest'
import { DEFAULT_WORKFLOW_STATES, createWorkspaceSchema, deriveTeamKey, isReservedSlug, slugify } from './domain'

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

describe('createWorkspaceSchema', () => {
  it('derives the slug from the name when none is given', () => {
    expect(createWorkspaceSchema.parse({ name: 'Acme Inc' })).toEqual({ name: 'Acme Inc', slug: 'acme-inc' })
  })

  it('rejects reserved slugs', () => {
    expect(createWorkspaceSchema.safeParse({ name: 'x', slug: 'settings' }).success).toBe(false)
  })

  it('rejects malformed slugs', () => {
    expect(createWorkspaceSchema.safeParse({ name: 'x', slug: 'Bad Slug' }).success).toBe(false)
  })
})

describe('DEFAULT_WORKFLOW_STATES', () => {
  it('covers every workflow category in board order', () => {
    expect(DEFAULT_WORKFLOW_STATES.map(s => s.type)).toEqual([
      'backlog', 'unstarted', 'started', 'started', 'completed', 'canceled'
    ])
  })
})
