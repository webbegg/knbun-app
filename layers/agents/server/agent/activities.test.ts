import { describe, expect, it } from 'vitest'
import { ACTIVITY_BODY_MAX } from '../../shared/sessions'
import { ACTION_LABEL_MAX, actionLabel, toActivities } from './activities'
import type { RuntimeMessage } from './runtime'

// Shapes recorded from the SDK (0.3.345), reduced by the live adapter to `RuntimeMessage`.
const assistant = (content: Extract<RuntimeMessage, { type: 'assistant' }>['content'], error?: string): RuntimeMessage =>
  ({ type: 'assistant', content, ...error === undefined ? {} : { error } })

describe('toActivities', () => {
  it('records assistant text as a response in a chat and a thought in research', () => {
    const message = assistant([{ type: 'text', text: '  The settings live in nuxt.config.ts.\n' }])
    expect(toActivities(message, 'chat')).toEqual([{ kind: 'response', body: 'The settings live in nuxt.config.ts.' }])
    expect(toActivities(message, 'research')).toEqual([{ kind: 'thought', body: 'The settings live in nuxt.config.ts.' }])
  })

  it('records each tool call as an action with a one-line label, in order with the text', () => {
    const cwd = '/repos/w1/p1'
    const message = assistant([
      { type: 'text', text: 'Let me look.' },
      { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: `${cwd}/layers/x.ts` } },
      { type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'useFoo', path: `${cwd}/layers` } },
      { type: 'tool_use', id: 't3', name: 'Glob', input: { pattern: '**/*.vue' } },
      { type: 'tool_use', id: 't4', name: 'WebSearch', input: { query: 'nuxt 4 runtime config' } },
      { type: 'tool_use', id: 't5', name: 'WebFetch', input: { url: 'https://nuxt.com/docs', prompt: 'x' } },
      { type: 'tool_use', id: 't6', name: 'mcp__knbun__get_doc', input: { id: 'd1' } }
    ])
    expect(toActivities(message, 'chat', cwd)).toEqual([
      { kind: 'response', body: 'Let me look.' },
      { kind: 'action', body: 'Read layers/x.ts' },
      { kind: 'action', body: 'Searched the code: useFoo in layers' },
      { kind: 'action', body: 'Listed files: **/*.vue' },
      { kind: 'action', body: 'Searched the web: nuxt 4 runtime config' },
      { kind: 'action', body: 'Fetched https://nuxt.com/docs' },
      { kind: 'action', body: 'knbun: get_doc' }
    ])
  })

  it('cuts a label to one line of 200 characters and a text to the activity limit', () => {
    const label = actionLabel('WebSearch', { query: `multi\nline ${'q'.repeat(400)}` })
    expect(label).toHaveLength(ACTION_LABEL_MAX)
    expect(label).not.toContain('\n')
    expect(label.endsWith('…')).toBe(true)
    const [long] = toActivities(assistant([{ type: 'text', text: 'x'.repeat(ACTIVITY_BODY_MAX + 10) }]), 'chat')
    expect(long!.body).toHaveLength(ACTIVITY_BODY_MAX)
  })

  it('skips empty text, and labels an unknown tool by its name', () => {
    expect(toActivities(assistant([{ type: 'text', text: '  ' }, { type: 'tool_use', id: 't', name: 'TodoWrite', input: {} }]), 'chat'))
      .toEqual([{ kind: 'action', body: 'TodoWrite' }])
  })

  it('turns a usage limit and an auth failure into errors with plain reasons', () => {
    expect(toActivities({ type: 'rate_limit', message: 'rejected (five_hour)' }, 'chat')).toEqual([{ kind: 'error', body: 'Claude usage limit reached' }])
    expect(toActivities(assistant([{ type: 'text', text: 'Invalid API key · Please run /login' }], 'authentication_failed'), 'chat')).toEqual([
      { kind: 'error', body: 'Claude rejected the login or API key' },
      { kind: 'response', body: 'Invalid API key · Please run /login' }
    ])
  })

  it('adds nothing for init and result messages', () => {
    expect(toActivities({ type: 'init', sessionId: 's', apiKeySource: 'none' }, 'chat')).toEqual([])
    expect(toActivities({ type: 'result', subtype: 'success', result: 'Done', costUsd: 0.1, turns: 2, durationMs: 10, errors: [] }, 'research')).toEqual([])
  })
})
