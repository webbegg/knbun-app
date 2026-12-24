import { describe, expect, it } from 'vitest'
import { boardsDeleteWarning } from './board-project-extensions'

describe('the project delete dialog warns about its boards (S6)', () => {
  it('says nothing when the project has no boards', async () => {
    expect(await boardsDeleteWarning(async () => 0)('acme', 'p1')).toBeNull()
  })

  it('names one board, or how many, deleted with everything on them', async () => {
    expect(await boardsDeleteWarning(async () => 1)('acme', 'p1')).toBe('Its board is deleted with it, with everything on it.')
    expect(await boardsDeleteWarning(async () => 3)('acme', 'p1')).toBe('Its 3 boards are deleted with it, with everything on them.')
  })

  it('asks for the boards of that project in that workspace', async () => {
    const asked: Array<[string, string]> = []
    await boardsDeleteWarning(async (slug, projectId) => {
      asked.push([slug, projectId])
      return 0
    })('acme', 'p1')
    expect(asked).toEqual([['acme', 'p1']])
  })
})
