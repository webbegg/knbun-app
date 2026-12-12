import { describe, expect, it } from 'vitest'
import { createProjectSchema, isOnProject, issuesProgress, progressRatio } from './projects'

describe('isOnProject', () => {
  it('counts its members and its lead', () => {
    const project = { leadId: 'ana', memberIds: ['mia', 'max'] }
    expect(isOnProject(project, 'mia')).toBe(true)
    expect(isOnProject(project, 'ana')).toBe(true)
    expect(isOnProject(project, 'eve')).toBe(false)
    expect(isOnProject({ leadId: null, memberIds: [] }, '')).toBe(false)
  })
})

describe('issuesProgress', () => {
  it('counts completed issues out of all but the canceled', () => {
    const stateType = new Map([['todo', 'unstarted'], ['done', 'completed'], ['nope', 'canceled']])
    const issues = ['todo', 'done', 'done', 'nope'].map(stateId => ({ stateId }))

    expect(issuesProgress(issues, stateType)).toEqual({ completed: 2, total: 3 })
    expect(issuesProgress([], stateType)).toEqual({ completed: 0, total: 0 })
  })
})

describe('progressRatio', () => {
  it('is the completed share, 0 with nothing to do', () => {
    expect(progressRatio({ completed: 1, total: 4 })).toBe(0.25)
    expect(progressRatio({ completed: 0, total: 0 })).toBe(0)
  })
})

describe('createProjectSchema', () => {
  it('starts planned, and takes only real calendar days', () => {
    expect(createProjectSchema.parse({ name: ' Launch ' })).toMatchObject({ name: 'Launch', status: 'planned' })
    expect(createProjectSchema.safeParse({ name: 'X', targetDate: '2028-02-29' }).success).toBe(true)
    expect(createProjectSchema.safeParse({ name: 'X', targetDate: '2027-02-29' }).success).toBe(false)
    expect(createProjectSchema.safeParse({ name: 'X', targetDate: '2027-02-30' }).success).toBe(false)
    expect(createProjectSchema.safeParse({ name: 'X', targetDate: '2027-13-45' }).success).toBe(false)
    expect(createProjectSchema.safeParse({ name: 'X', targetDate: '31/03/2027' }).success).toBe(false)
  })
})
