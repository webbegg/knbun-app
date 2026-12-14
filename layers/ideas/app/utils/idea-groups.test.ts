import { describe, expect, it } from 'vitest'
import type { IdeaSummary } from '#layers/ideas/shared/domain'
import type { IdeaState } from '#layers/ideas/shared/ideas'
import { groupIdeas, IDEA_GROUPS } from './idea-groups'

const idea = (id: string, state: IdeaState, updatedAt = 1000): IdeaSummary => ({
  id, title: `Idea ${id}`, state, evaluationNote: null, answer: null, archivedReason: null, round: 1, createdBy: null, createdAt: 1, updatedAt
})
const ids = (groups: ReturnType<typeof groupIdeas>, key: string) => groups.find(g => g.key === key)?.ideas.map(i => i.id)

describe('groupIdeas', () => {
  it('lists the groups in the view order, with their labels', () => {
    expect(IDEA_GROUPS.map(g => g.label)).toEqual(['Needs your answer', 'Evaluating', 'New', 'Proposed', 'Resolved', 'Archived'])
  })

  it('puts an evaluating idea that awaits an answer under Needs your answer, not Evaluating', () => {
    const groups = groupIdeas([idea('a', 'evaluating'), idea('b', 'evaluating')], new Set(['b']))
    expect(ids(groups, 'needsAnswer')).toEqual(['b'])
    expect(ids(groups, 'evaluating')).toEqual(['a'])
  })

  it('files each other state under its own group', () => {
    const groups = groupIdeas([idea('n', 'new'), idea('p', 'proposed'), idea('r', 'resolved'), idea('x', 'archived')], new Set())
    expect(ids(groups, 'new')).toEqual(['n'])
    expect(ids(groups, 'proposed')).toEqual(['p'])
    expect(ids(groups, 'resolved')).toEqual(['r'])
    expect(ids(groups, 'archived')).toEqual(['x'])
  })

  it('ignores an awaiting id whose idea is not evaluating', () => {
    expect(ids(groupIdeas([idea('p', 'proposed')], new Set(['p'])), 'proposed')).toEqual(['p'])
  })

  it('keeps the input order inside a group and leaves empty groups out', () => {
    const groups = groupIdeas([idea('a', 'new'), idea('b', 'new')], new Set())
    expect(groups.map(g => g.key)).toEqual(['new'])
    expect(ids(groups, 'new')).toEqual(['a', 'b'])
  })

  it('returns no groups for no ideas', () => {
    expect(groupIdeas([], new Set())).toEqual([])
  })
})
