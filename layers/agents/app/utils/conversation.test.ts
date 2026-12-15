import { describe, expect, it } from 'vitest'
import type { SessionActivity } from '#layers/agents/shared/sessions'
import { composerKey, composerState, conversationItems, formatCost } from './conversation'

let at = 0
const activity = (kind: SessionActivity['kind'], body: string = kind, author: SessionActivity['author'] = null): SessionActivity =>
  ({ id: `a${++at}`, kind, body, author, createdAt: at })

describe('conversationItems', () => {
  it('keeps prompts, answers, questions and errors in order, folding each run of actions into one steps item', () => {
    const ana = { id: 'ana', name: 'Ana' }
    const items = conversationItems([
      activity('prompt', 'Where is the config?', ana),
      activity('action', 'Read nuxt.config.ts'),
      activity('action', 'knbun: get_doc'),
      activity('response', 'In nuxt.config.ts.'),
      activity('prompt', 'And the env?', ana),
      activity('action', 'Searched the code: NUXT_'),
      activity('elicitation', 'Which env?'),
      activity('error', 'Stopped by Ana')
    ])
    expect(items.map(i => i.type)).toEqual(['prompt', 'steps', 'answer', 'prompt', 'steps', 'question', 'error'])
    const [, steps] = items
    expect(steps).toMatchObject({ type: 'steps', activities: [{ body: 'Read nuxt.config.ts' }, { body: 'knbun: get_doc' }] })
    expect(items[0]).toMatchObject({ type: 'prompt', activity: { author: ana } })
  })

  it('shows research thoughts as answers, and an empty list as nothing', () => {
    expect(conversationItems([activity('thought', 'Looking into it')]).map(i => i.type)).toEqual(['answer'])
    expect(conversationItems([])).toEqual([])
  })

  it('gives each steps item a stable key from its first action', () => {
    const first = activity('action')
    const items = conversationItems([first, activity('action')])
    expect(items).toEqual([{ type: 'steps', key: `steps-${first.id}`, activities: expect.any(Array) }])
  })

  it('starts new steps after an error or a question', () => {
    const kinds = ['action', 'error', 'action', 'elicitation', 'action'] as const
    expect(conversationItems(kinds.map(k => activity(k))).map(i => i.type)).toEqual(['steps', 'error', 'steps', 'question', 'steps'])
  })
})

describe('composerState', () => {
  const chat = { tool: 'knbun' as const, kind: 'chat' as const, state: 'active' as const, running: false }

  it('shows the composer only on a chat, to owners and admins', () => {
    expect(composerState(chat, true)).toEqual({ visible: true, disabled: false, hint: null })
    expect(composerState(chat, false).visible).toBe(false)
    expect(composerState({ ...chat, kind: 'research' }, true).visible).toBe(false)
    expect(composerState({ ...chat, tool: 'claude-code', kind: 'external' }, true).visible).toBe(false)
  })

  it('is disabled while a run goes and once the chat has ended, saying why', () => {
    expect(composerState({ ...chat, running: true }, true)).toEqual({ visible: true, disabled: true, hint: 'knbun is answering…' })
    for (const state of ['complete', 'error', 'stale'] as const) {
      expect(composerState({ ...chat, state }, true)).toEqual({ visible: true, disabled: true, hint: 'This chat has ended' })
    }
  })

  it('shows the composer on a coding session too, which works rather than answers (M6 S6)', () => {
    const coding = { ...chat, kind: 'coding' as const }
    expect(composerState(coding, true)).toEqual({ visible: true, disabled: false, hint: null })
    expect(composerState(coding, false).visible).toBe(false)
    expect(composerState({ ...coding, running: true }, true)).toEqual({ visible: true, disabled: true, hint: 'knbun is working…' })
    expect(composerState({ ...coding, state: 'complete' }, true)).toEqual({ visible: true, disabled: true, hint: 'This coding session has ended' })
  })

  it('takes a message that answers a question', () => {
    expect(composerState({ ...chat, state: 'awaitingInput' }, true)).toEqual({ visible: true, disabled: false, hint: 'knbun asked you something: your message answers it' })
  })
})

describe('composerKey', () => {
  it('sends on Enter, adds a line on Shift+Enter, and leaves IME composition alone', () => {
    expect(composerKey({ key: 'Enter', shiftKey: false, isComposing: false })).toBe('send')
    expect(composerKey({ key: 'Enter', shiftKey: true, isComposing: false })).toBe('newline')
    expect(composerKey({ key: 'Enter', shiftKey: false, isComposing: true })).toBeNull()
    expect(composerKey({ key: 'a', shiftKey: false, isComposing: false })).toBeNull()
  })

  it('leaves the Enter that ends a Safari IME composition alone (keyCode 229)', () => {
    expect(composerKey({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 229 })).toBeNull()
  })
})

describe('formatCost', () => {
  it('shows dollars to the cent, and tiny costs as under a cent', () => {
    expect(formatCost(0)).toBe('$0.00')
    expect(formatCost(0.0012)).toBe('<$0.01')
    expect(formatCost(0.0049)).toBe('<$0.01')
    expect(formatCost(0.005)).toBe('$0.01')
    expect(formatCost(0.0234)).toBe('$0.02')
    expect(formatCost(1.5)).toBe('$1.50')
  })
})
