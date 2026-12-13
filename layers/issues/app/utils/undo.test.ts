import { describe, expect, it } from 'vitest'
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import { describeUpdate, inversePatch, isUndoablePatch, withMilestoneCleared } from './undo'

const team: TeamWithStates = {
  id: 't',
  name: 'Eng',
  key: 'ENG',
  archived: false,
  memberIds: ['ana'],
  states: [
    { id: 'todo', name: 'Todo', type: 'unstarted', color: '#fff', position: 0 },
    { id: 'doing', name: 'In Progress', type: 'started', color: '#fff', position: 1 }
  ]
}
const members = [{ id: 'ana', name: 'Ana', kind: 'human' as const }]

const issue = (n: number, patch: Partial<Issue> = {}): Issue => ({
  id: `i${n}`,
  teamId: 't',
  number: n,
  identifier: `ENG-${n}`,
  title: `Issue ${n}`,
  description: '',
  stateId: 'todo',
  priority: 0,
  assigneeId: null,
  parentId: null,
  labelIds: [],
  projectId: null,
  milestoneId: null,
  creatorId: 'ana',
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  deletedBy: null,
  ...patch
})

describe('isUndoablePatch', () => {
  it('offers undo for property changes only, not for text edits', () => {
    expect(isUndoablePatch({ stateId: 'doing' })).toBe(true)
    expect(isUndoablePatch({ priority: 2, assigneeId: null })).toBe(true)
    expect(isUndoablePatch({ labelIds: ['bug'] })).toBe(true)
    expect(isUndoablePatch({ projectId: null })).toBe(true)
    expect(isUndoablePatch({ milestoneId: 'm1' })).toBe(true)
    expect(isUndoablePatch({ projectId: 'p2', milestoneId: null })).toBe(true)
    expect(isUndoablePatch({ title: 'New' })).toBe(false)
    expect(isUndoablePatch({ description: 'x' })).toBe(false)
    expect(isUndoablePatch({ stateId: 'doing', title: 'New' })).toBe(false)
    expect(isUndoablePatch({})).toBe(false)
  })
})

describe('inversePatch', () => {
  it('restores the patched fields to the values the issue had', () => {
    expect(inversePatch(issue(1, { stateId: 'todo', priority: 3 }), { stateId: 'doing' })).toEqual({ stateId: 'todo' })
    expect(inversePatch(issue(1, { assigneeId: null, priority: 3 }), { assigneeId: 'ana', priority: 1 })).toEqual({ assigneeId: null, priority: 3 })
    expect(inversePatch(issue(1, { labelIds: ['ui'] }), { labelIds: ['ui', 'bug'] })).toEqual({ labelIds: ['ui'] })
  })

  it('puts the milestone back when undoing a move to another project', () => {
    const inAlpha = issue(1, { projectId: 'p1', milestoneId: 'm1' })
    expect(inversePatch(inAlpha, withMilestoneCleared(inAlpha, { projectId: 'p2' }))).toEqual({ projectId: 'p1', milestoneId: 'm1' })
  })
})

describe('withMilestoneCleared', () => {
  it('clears the milestone when the issue moves to another project, as the server does', () => {
    const inAlpha = issue(1, { projectId: 'p1', milestoneId: 'm1' })
    expect(withMilestoneCleared(inAlpha, { projectId: 'p2' })).toEqual({ projectId: 'p2', milestoneId: null })
    expect(withMilestoneCleared(inAlpha, { projectId: null })).toEqual({ projectId: null, milestoneId: null })
  })

  it('leaves the patch alone otherwise', () => {
    const inAlpha = issue(1, { projectId: 'p1', milestoneId: 'm1' })
    expect(withMilestoneCleared(inAlpha, { projectId: 'p1' })).toEqual({ projectId: 'p1' })
    expect(withMilestoneCleared(inAlpha, { projectId: 'p2', milestoneId: 'm2' })).toEqual({ projectId: 'p2', milestoneId: 'm2' })
    expect(withMilestoneCleared(issue(1, { projectId: 'p1' }), { projectId: 'p2' })).toEqual({ projectId: 'p2' })
    expect(withMilestoneCleared(inAlpha, { stateId: 'doing' })).toEqual({ stateId: 'doing' })
  })
})

describe('describeUpdate', () => {
  it('names the issue and the new value', () => {
    expect(describeUpdate([issue(1)], { stateId: 'doing' }, team, members)).toBe('ENG-1 moved to In Progress')
    expect(describeUpdate([issue(1)], { priority: 2 }, team, members)).toBe('ENG-1 priority set to High')
    expect(describeUpdate([issue(1)], { assigneeId: 'ana' }, team, members)).toBe('ENG-1 assigned to Ana')
    expect(describeUpdate([issue(1)], { assigneeId: null }, team, members)).toBe('ENG-1 unassigned')
    const projects = [{ id: 'p1', name: 'Launch', status: 'started' as const, leadId: null, targetDate: null, repoUrl: null }]
    expect(describeUpdate([issue(1)], { projectId: 'p1' }, team, members, projects)).toBe('ENG-1 moved to Launch')
    expect(describeUpdate([issue(1)], { projectId: null }, team, members, projects)).toBe('ENG-1 removed from its project')
    expect(describeUpdate([issue(1), issue(2)], { projectId: null }, team, members, projects)).toBe('2 issues removed from their projects')
    // The milestone that goes with a project move doesn't change the wording.
    expect(describeUpdate([issue(1)], { projectId: 'p1', milestoneId: null }, team, members, projects)).toBe('ENG-1 moved to Launch')
    const milestones = [{ id: 'm1', projectId: 'p1', name: 'Alpha', targetDate: null }]
    expect(describeUpdate([issue(1)], { milestoneId: 'm1' }, team, members, projects, milestones)).toBe('ENG-1 moved to Alpha')
    expect(describeUpdate([issue(1)], { milestoneId: null }, team, members, projects, milestones)).toBe('ENG-1 removed from its milestone')
  })

  it('counts several issues instead of listing them', () => {
    expect(describeUpdate([issue(1), issue(2), issue(3)], { stateId: 'doing' }, team, members)).toBe('3 issues moved to In Progress')
  })

  it('falls back to a generic message for unknown values or several fields', () => {
    expect(describeUpdate([issue(1)], { stateId: 'ghost' }, team, members)).toBe('ENG-1 updated')
    expect(describeUpdate([issue(1)], { stateId: 'doing', priority: 1 }, team, members)).toBe('ENG-1 updated')
  })
})
