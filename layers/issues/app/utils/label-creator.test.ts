import { describe, expect, it } from 'vitest'
import { labelCreator, labelToCreate, registerLabelCreator } from './label-creator'

const labels = [{ id: 'bug', name: 'Bug', color: '#eb5757' }, { id: 'eq', name: 'Équipe', color: '#4ea7fc' }]

describe('labelToCreate', () => {
  it('offers the typed name when no label has it', () => {
    expect(labelToCreate('  Frontend ', labels)).toBe('Frontend')
    // A fuzzy match is not the same name: "Bu" can still be created.
    expect(labelToCreate('Bu', labels)).toBe('Bu')
  })

  it('offers nothing for an empty query or a name that exists, in any case or spelling', () => {
    expect(labelToCreate('   ', labels)).toBeUndefined()
    expect(labelToCreate('BUG', labels)).toBeUndefined()
    expect(labelToCreate('équipe', labels)).toBeUndefined()
    expect(labelToCreate('équipe', labels)).toBeUndefined()
  })
})

describe('registerLabelCreator', () => {
  it('makes the registered creator available', async () => {
    const create = async (_slug: string, name: string) => ({ id: 'new', name, color: '#000000' })
    registerLabelCreator(create)

    expect(labelCreator()).toBe(create)
  })
})
