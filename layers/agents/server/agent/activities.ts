import type { AgentActivityKind, ServerSessionKind } from '../../shared/sessions'
import { ACTIVITY_BODY_MAX } from '../../shared/sessions'
import type { RuntimeMessage } from './runtime'

/** An action's one-line label is cut to this length. */
export const ACTION_LABEL_MAX = 200

export interface RunActivity {
  readonly kind: AgentActivityKind
  readonly body: string
}

const cut = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, max - 1)}…`
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const field = (input: unknown, key: string): string | undefined => {
  const value = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[key] : undefined
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** The one-line label of a tool call, e.g. `Read layers/x.ts` or `knbun: get_doc`. */
export function actionLabel(name: string, input: unknown, cwd?: string): string {
  const relative = (path: string | undefined) =>
    path !== undefined && cwd !== undefined && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(name)
  let label: string
  if (mcp) {
    label = `${mcp[1]}: ${mcp[2]}`
  } else {
    switch (name) {
      case 'Read':
        label = `Read ${relative(field(input, 'file_path')) ?? 'a file'}`
        break
      case 'Grep': {
        const where = relative(field(input, 'path'))
        label = `Searched the code: ${field(input, 'pattern') ?? ''}${where ? ` in ${where}` : ''}`
        break
      }
      case 'Glob':
        label = `Listed files: ${field(input, 'pattern') ?? ''}`
        break
      case 'Edit':
        label = `Edited ${relative(field(input, 'file_path')) ?? 'a file'}`
        break
      case 'Write':
        label = `Wrote ${relative(field(input, 'file_path')) ?? 'a file'}`
        break
      case 'Bash':
        label = `Ran ${field(input, 'command') ?? 'a command'}`
        break
      case 'WebSearch':
        label = `Searched the web: ${field(input, 'query') ?? ''}`
        break
      case 'WebFetch':
        label = `Fetched ${field(input, 'url') ?? 'a page'}`
        break
      default:
        label = name
    }
  }
  return cut(oneLine(label), ACTION_LABEL_MAX)
}

/** Plain reasons for the SDK's assistant-message errors. */
const ASSISTANT_ERRORS: Record<string, string> = {
  authentication_failed: 'Claude rejected the login or API key',
  oauth_org_not_allowed: 'This Claude account\'s organization is not allowed',
  billing_error: 'Claude billing failed for this login or key',
  rate_limit: 'Claude usage limit reached',
  overloaded: 'Claude is overloaded; try again later',
  model_not_found: 'The chosen model is not available to this login or key'
}

/**
 * What a runtime message adds to the session's activity: assistant text as a `response`
 * (chat, coding) or a `thought` (research, evaluation), each tool call as an `action` with a one-line label,
 * and a usage limit or an auth failure as an `error` with a plain reason. The result and
 * init messages add nothing (the runner records the end).
 */
export function toActivities(message: RuntimeMessage, kind: ServerSessionKind, cwd?: string): RunActivity[] {
  switch (message.type) {
    case 'assistant': {
      const activities: RunActivity[] = []
      if (message.error !== undefined) {
        activities.push({ kind: 'error', body: ASSISTANT_ERRORS[message.error] ?? `Claude answered with an error (${message.error})` })
      }
      for (const block of message.content) {
        if (block.type === 'text') {
          const text = block.text.trim()
          if (text !== '') activities.push({ kind: kind === 'chat' || kind === 'coding' ? 'response' : 'thought', body: cut(text, ACTIVITY_BODY_MAX) })
        } else {
          activities.push({ kind: 'action', body: actionLabel(block.name, block.input, cwd) })
        }
      }
      return activities
    }
    case 'rate_limit':
      return [{ kind: 'error', body: 'Claude usage limit reached' }]
    default:
      return []
  }
}
