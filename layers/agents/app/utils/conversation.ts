import { isFinalSessionState } from '#layers/agents/shared/sessions'
import type { SessionActivity, SessionKind, SessionState, SessionTool } from '#layers/agents/shared/sessions'

/** One entry of a server session's conversation (M3 S8). */
export type ConversationItem
  = | { type: 'prompt' | 'answer' | 'question' | 'error', key: string, activity: SessionActivity }
  /** Consecutive tool calls, shown folded as "N steps". */
    | { type: 'steps', key: string, activities: SessionActivity[] }

/**
 * A server session's activities as a conversation: people's prompts, knbun's answers
 * (responses, or research thoughts), its questions and errors, and each run of actions
 * folded into one steps item.
 */
export function conversationItems(activities: readonly SessionActivity[]): ConversationItem[] {
  const items: ConversationItem[] = []
  for (const activity of activities) {
    if (activity.kind === 'action') {
      const last = items.at(-1)
      if (last?.type === 'steps') last.activities.push(activity)
      else items.push({ type: 'steps', key: `steps-${activity.id}`, activities: [activity] })
      continue
    }
    const type = activity.kind === 'prompt' ? 'prompt' : activity.kind === 'elicitation' ? 'question' : activity.kind === 'error' ? 'error' : 'answer'
    items.push({ type, key: activity.id, activity })
  }
  return items
}

/** Whether the composer shows (chats, and coding sessions: M6 S6), takes a message, and what it says when it doesn't. */
export function composerState(
  session: { tool: SessionTool, kind: SessionKind, state: SessionState, running: boolean },
  canManage: boolean
): { visible: boolean, disabled: boolean, hint: string | null } {
  const coding = session.kind === 'coding'
  const visible = canManage && session.tool === 'knbun' && (session.kind === 'chat' || coding)
  if (isFinalSessionState(session.state)) return { visible, disabled: true, hint: coding ? 'This coding session has ended' : 'This chat has ended' }
  if (session.running) return { visible, disabled: true, hint: coding ? 'knbun is working…' : 'knbun is answering…' }
  if (session.state === 'awaitingInput') return { visible, disabled: false, hint: 'knbun asked you something: your message answers it' }
  return { visible, disabled: false, hint: null }
}

/**
 * Enter sends, Shift+Enter adds a line; nothing while an IME is composing. Safari reports the
 * Enter that ends a composition with `isComposing` false but `keyCode` 229.
 */
export function composerKey(event: { key: string, shiftKey: boolean, isComposing: boolean, keyCode?: number }): 'send' | 'newline' | null {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return null
  return event.shiftKey ? 'newline' : 'send'
}

/** A run's or session's cost in dollars, to the cent. */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.005) return '<$0.01'
  return `$${usd.toFixed(2)}`
}
