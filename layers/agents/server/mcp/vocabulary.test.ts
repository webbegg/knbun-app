import { describe, expect, it } from 'vitest'
import type { WorkspaceShell } from '#layers/workspace/shared/types'
import type { Issue } from '#layers/issues/shared/types'
import { createVocabulary } from './vocabulary'

const states = [
  { id: 's-backlog', name: 'Backlog', type: 'backlog', color: '', position: 0 },
  { id: 's-todo', name: 'Todo', type: 'unstarted', color: '', position: 1 },
  { id: 's-doing', name: 'In Progress', type: 'started', color: '', position: 2 },
  { id: 's-done', name: 'Done', type: 'completed', color: '', position: 3 }
] as const

const shell: WorkspaceShell = {
  workspace: { id: 'w', name: 'Acme', slug: 'acme' },
  role: 'member',
  teams: [
    { id: 't-ar', name: 'Rocket', key: 'AR', archived: false, states: [...states], memberIds: ['bot', 'ana', 'ann'] },
    { id: 't-ops', name: 'Ops', key: 'OPS', archived: false, states: [...states], memberIds: ['bot'] }
  ],
  members: [
    { id: 'bot', name: 'Claude', kind: 'agent' },
    { id: 'ana', name: 'Ana Lopez', kind: 'human' },
    { id: 'ann', name: 'Ann', kind: 'human' },
    { id: 'out', name: 'Outsider', kind: 'human' }
  ],
  labels: [
    { id: 'l-bug', name: 'Bug', color: '#eb5757' },
    { id: 'l-ui', name: 'UI', color: '#4ea7fc' }
  ],
  projects: [
    { id: 'p-launch', name: 'Launch', status: 'started', leadId: 'ana', targetDate: null, repoUrl: null }
  ],
  milestones: [
    { id: 'm-alpha', projectId: 'p-launch', name: 'Alpha', targetDate: null }
  ]
}

const vocab = createVocabulary(shell, 'bot')
const ar = shell.teams[0]!

describe('MCP vocabulary', () => {
  it('finds a team by key in any case, or the only team when there is one', () => {
    expect(vocab.team('ar').id).toBe('t-ar')
    expect(() => vocab.team(undefined)).toThrow(/AR, OPS/)
    expect(() => vocab.team('XX')).toThrow(/Unknown team "XX".*AR, OPS/)
    expect(createVocabulary({ ...shell, teams: [ar] }, 'bot').team(undefined).id).toBe('t-ar')
  })

  it('needs an archived team named, so the only other one is the default', () => {
    const withArchive = createVocabulary({ ...shell, teams: [ar, { ...shell.teams[1]!, archived: true }] }, 'bot')

    expect(withArchive.team(undefined).id).toBe('t-ar')
    expect(withArchive.team('ops').id).toBe('t-ops')
  })

  it('reads a status by name or by kind', () => {
    expect(vocab.status(ar, 'in progress')).toBe('s-doing')
    expect(vocab.status(ar, 'started')).toBe('s-doing')
    expect(vocab.status(ar, 'unstarted')).toBe('s-todo')
    expect(() => vocab.status(ar, 'Shipped')).toThrow(/Backlog, Todo, In Progress, Done/)
  })

  it('reads a priority by label or number', () => {
    expect(vocab.priority('urgent')).toBe(1)
    expect(vocab.priority('No priority')).toBe(0)
    expect(vocab.priority('none')).toBe(0)
    expect(vocab.priority(3)).toBe(3)
    expect(() => vocab.priority('critical')).toThrow(/Urgent, High, Medium, Low/)
  })

  it('reads an assignee as me, nobody, or a team member by name', () => {
    expect(vocab.assignee(ar, 'me')).toBe('bot')
    expect(vocab.assignee(ar, null)).toBeNull()
    expect(vocab.assignee(ar, 'unassigned')).toBeNull()
    expect(vocab.assignee(ar, 'ana lopez')).toBe('ana')
    expect(vocab.assignee(ar, 'Ann')).toBe('ann')
    // A workspace member outside the team can't be assigned.
    expect(() => vocab.assignee(ar, 'Outsider')).toThrow(/Claude, Ana Lopez, Ann/)
  })

  it('refuses to guess between two members with the same name', () => {
    const twins = createVocabulary({
      ...shell,
      teams: [{ ...ar, memberIds: ['bot', 'ana', 'ana2'] }],
      members: [...shell.members, { id: 'ana2', name: 'Ana Lopez', kind: 'agent' }]
    }, 'bot')

    expect(() => twins.assignee(twins.team('AR'), 'Ana Lopez')).toThrow(/2 members of AR are called "Ana Lopez"/)
  })

  it('reads label names in any case, without repeats', () => {
    expect(vocab.labels(['ui', ' BUG ', 'Ui'])).toEqual(['l-ui', 'l-bug'])
    expect(() => vocab.labels(['Bug', 'Nope'])).toThrow('Unknown label "Nope". Labels: Bug, UI')
    // Same rule as the unique index: Unicode spellings of one name match.
    expect(vocab.labels(['ＢＵＧ'])).toEqual(['l-bug'])
  })

  it('reads a project by name in any case, or none', () => {
    expect(vocab.project(' launch ')).toBe('p-launch')
    expect(vocab.project(null)).toBeNull()
    expect(vocab.project('No project')).toBeNull()
    expect(() => vocab.project('Gamma')).toThrow('Unknown project "Gamma". Projects: Launch')
  })

  it('resolves milestones within a project', () => {
    expect(vocab.milestone('p-launch', 'ALPHA')).toBe('m-alpha')
    expect(vocab.milestone('p-launch', 'no milestone')).toBeNull()
    expect(vocab.milestone(null, null)).toBeNull()
    expect(() => vocab.milestone('p-launch', 'Beta')).toThrow('Unknown milestone "Beta" in Launch. Milestones: Alpha')
    expect(() => vocab.milestone(null, 'Alpha')).toThrow('Put the issue in a project before choosing a milestone')
  })

  it('describes an issue with names instead of ids', () => {
    const issue: Issue = {
      id: 'i1', teamId: 't-ar', number: 2, identifier: 'AR-2', title: 'Fix', description: 'Body', stateId: 's-doing',
      priority: 2, assigneeId: 'ana', parentId: 'i0', labelIds: ['l-bug', 'l-gone'], projectId: 'p-launch', milestoneId: 'm-alpha', creatorId: 'bot', createdAt: 0, updatedAt: 0, deletedAt: null, deletedBy: null
    }

    expect(vocab.describe(issue, new Map([['i0', 'AR-1']]))).toEqual({
      identifier: 'AR-2', title: 'Fix', status: 'In Progress', priority: 'High', assignee: 'Ana Lopez', parent: 'AR-1', labels: ['Bug'], project: 'Launch', milestone: 'Alpha'
    })
    expect(vocab.describe({ ...issue, projectId: 'p-gone' }, new Map()).project).toBeNull()
    expect(vocab.describe({ ...issue, milestoneId: 'm-gone' }, new Map()).milestone).toBeNull()
    expect(vocab.describe({ ...issue, assigneeId: null, parentId: null, priority: 0 }, new Map())).toMatchObject({ assignee: null, parent: null, priority: 'No priority' })
  })
})
