import { describe, expect, it } from 'vitest'
import type { Session, SessionState } from '#layers/agents/shared/sessions'
import { groupSessions, needsInputCount } from './workbench'

const session = (id: string, state: SessionState, projectId: string | null): Session => ({
  id,
  state,
  targetKind: 'issue',
  targetLabel: id.toUpperCase(),
  issue: id.toUpperCase(),
  projectId,
  agent: { id: 'a', name: 'Claude' },
  createdBy: null,
  tool: 'claude-code',
  kind: 'external',
  running: false,
  costUsd: 0,
  turns: 0,
  summary: null,
  outcome: null,
  createdAt: 0,
  lastCallAt: 0,
  expiresAt: 1,
  completedAt: null,
  activityCount: 0,
  artifactCount: 0,
  lastActivity: null
})

const projects = [{ id: 'p-site', name: 'Site' }, { id: 'p-launch', name: 'Launch' }]

describe('groupSessions (S9)', () => {
  it('puts sessions needing input first, then the rest by project (by name), "No project" last, keeping list order', () => {
    const listed = [
      session('s1', 'active', null),
      session('s2', 'awaitingInput', 'p-site'),
      session('s3', 'complete', 'p-site'),
      session('s4', 'active', 'p-launch'),
      session('s5', 'awaitingInput', null),
      session('s6', 'stale', 'p-gone')
    ]
    const { needsInput, groups } = groupSessions(listed, projects)

    expect(needsInput.map(s => s.id)).toEqual(['s2', 's5'])
    expect(groups.map(g => [g.name, g.sessions.map(s => s.id)])).toEqual([
      ['Launch', ['s4']],
      ['Site', ['s3']],
      ['No project', ['s1', 's6']]
    ])
  })

  it('has no groups for an empty list', () => {
    expect(groupSessions([], projects)).toEqual({ needsInput: [], groups: [] })
  })
})

describe('needsInputCount (S9)', () => {
  it('counts the sessions awaiting input in the visible list', () => {
    expect(needsInputCount([session('a', 'awaitingInput', null), session('b', 'active', null), session('c', 'awaitingInput', 'p')])).toBe(2)
    expect(needsInputCount(undefined)).toBe(0)
  })
})
