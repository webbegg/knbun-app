import { describe, expect, it } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { claudeExecutable, sdkOptions, toRuntimeMessage } from './live-runtime'
import type { RuntimeOptions } from './runtime'

const base: RuntimeOptions = {
  prompt: 'Hi',
  cwd: '/work',
  model: 'sonnet',
  tools: ['WebFetch'],
  allowedTools: ['WebFetch', 'mcp__knbun__get_doc'],
  maxTurns: 5,
  maxBudgetUsd: 0.5,
  env: { PATH: '/bin' }
}

describe('sdkOptions', () => {
  it('never reads settings files or prompts, and passes the caps, env and allowlists as given', () => {
    const abort = new AbortController()
    const options = sdkOptions({ ...base, resume: 'sdk-1', systemPrompt: 'Rules', mcpServers: { knbun: { type: 'http', url: 'http://localhost:3000/mcp', headers: { Authorization: 'Bearer t' } } } }, abort)
    expect(options).toMatchObject({
      cwd: '/work', model: 'sonnet', tools: ['WebFetch'], allowedTools: ['WebFetch', 'mcp__knbun__get_doc'],
      permissionMode: 'dontAsk', settingSources: [], maxTurns: 5, maxBudgetUsd: 0.5, env: { PATH: '/bin' },
      resume: 'sdk-1', systemPrompt: 'Rules', abortController: abort,
      mcpServers: { knbun: { type: 'http', url: 'http://localhost:3000/mcp', headers: { Authorization: 'Bearer t' } } }
    })
    expect(options.hooks).toBeUndefined()
    expect(sdkOptions(base, abort)).not.toHaveProperty('resume')
  })

  it('runs a coding run\'s commands in the SDK\'s sandbox, never unsandboxed, its settings off the command line (M6 S3, D2)', () => {
    const sandbox = { allowWrite: ['/work'], denyRead: ['~/.ssh', '/repos'], allowRead: ['/work'], allowedDomains: ['registry.npmjs.org'] }
    const options = sdkOptions({ ...base, sandbox }, new AbortController())
    expect(options.sandbox).toEqual({
      enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      filesystem: { allowWrite: ['/work'], denyRead: ['~/.ssh', '/repos'], allowRead: ['/work'] },
      credentials: { preset: 'standard' },
      network: { allowedDomains: ['registry.npmjs.org'], strictAllowlist: true, allowLocalBinding: false }
    })
    expect(options.settingsDelivery).toBe('initialize')
    expect(sdkOptions(base, new AbortController())).not.toHaveProperty('sandbox')
  })

  it('turns the guard into a blocking PreToolUse hook whose denial carries the reason', async () => {
    const options = sdkOptions({ ...base, preToolUse: async tool => tool === 'Read' ? { allow: false, reason: 'outside' } : { allow: true } }, new AbortController())
    const [matcher] = options.hooks!.PreToolUse!
    expect(matcher!.onFailure).toBe('block')
    expect(matcher!.matcher).toBeUndefined()
    const hook = matcher!.hooks[0]!
    const signal = new AbortController().signal
    const call = (tool_name: string) => hook({ hook_event_name: 'PreToolUse', tool_name, tool_input: {}, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '/work' } as never, 't', { signal })
    expect(await call('Read')).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'outside' } })
    expect(await call('WebFetch')).toEqual({})
  })
})

describe('claudeExecutable', () => {
  it('prefers NUXT_AGENT_CLAUDE_PATH, else finds the SDK\'s native binary from the app\'s own node_modules', () => {
    expect(claudeExecutable('/opt/claude/bin/claude')).toBe('/opt/claude/bin/claude')
    // A production build ships only sdk.mjs; the binary stays in the app's node_modules (M3 L-T5).
    const found = claudeExecutable('', process.cwd())
    expect(found).toMatch(/claude-agent-sdk-[a-z0-9-]+\/claude(\.exe)?$/)
    expect(existsSync(found!)).toBe(true)
    expect(claudeExecutable('', tmpdir())).toBeUndefined()
  })

  it('passes it to the SDK when known', () => {
    expect(sdkOptions(base, new AbortController(), '/x/claude').pathToClaudeCodeExecutable).toBe('/x/claude')
    expect(sdkOptions(base, new AbortController())).not.toHaveProperty('pathToClaudeCodeExecutable')
  })
})

describe('toRuntimeMessage', () => {
  const sdk = (message: Record<string, unknown>) => message as unknown as SDKMessage

  it('keeps init, the main agent\'s text and tool calls, and the result', () => {
    expect(toRuntimeMessage(sdk({ type: 'system', subtype: 'init', session_id: 's1', apiKeySource: 'none' }))).toEqual({ type: 'init', sessionId: 's1', apiKeySource: 'none' })
    expect(toRuntimeMessage(sdk({
      type: 'assistant', parent_tool_use_id: null,
      message: { content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Hi' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a' } }] }
    }))).toEqual({ type: 'assistant', content: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a' } }] })
    expect(toRuntimeMessage(sdk({ type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { content: [] } }))).toEqual({ type: 'assistant', content: [], error: 'authentication_failed' })
    expect(toRuntimeMessage(sdk({ type: 'result', subtype: 'success', result: 'Done', total_cost_usd: 0.1, num_turns: 3, duration_ms: 1000 })))
      .toEqual({ type: 'result', subtype: 'success', result: 'Done', costUsd: 0.1, turns: 3, durationMs: 1000, errors: [] })
    expect(toRuntimeMessage(sdk({ type: 'result', subtype: 'error_max_turns', errors: ['x'], total_cost_usd: 0.2, num_turns: 5, duration_ms: 9 })))
      .toEqual({ type: 'result', subtype: 'error_max_turns', costUsd: 0.2, turns: 5, durationMs: 9, errors: ['x'] })
  })

  it('ends a run only on a rejected rate limit, not on the allowed or warning events the SDK also sends', () => {
    expect(toRuntimeMessage(sdk({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }))).toBeUndefined()
    expect(toRuntimeMessage(sdk({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', utilization: 0.9 } }))).toBeUndefined()
    expect(toRuntimeMessage(sdk({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour' } }))).toEqual({ type: 'rate_limit', message: 'rejected (five_hour)' })
  })

  it('keeps the main agent\'s tool results, their text joined (M6 S4\'s setup reads them)', () => {
    expect(toRuntimeMessage(sdk({
      type: 'user', parent_tool_use_id: null,
      message: { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 't1', content: 'added 3 packages', is_error: false },
        { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'npm ERR!' }, { type: 'text', text: 'exit 1' }], is_error: true },
        { type: 'text', text: 'ignored' }
      ] }
    }))).toEqual({ type: 'tool_results', results: [{ toolUseId: 't1', isError: false, text: 'added 3 packages' }, { toolUseId: 't2', isError: true, text: 'npm ERR!\nexit 1' }] })
    expect(toRuntimeMessage(sdk({ type: 'user', parent_tool_use_id: 't9', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y' }] } }))).toBeUndefined()
    expect(toRuntimeMessage(sdk({ type: 'user', parent_tool_use_id: null, message: { content: 'a prompt' } }))).toBeUndefined()
  })

  it('ignores sub-agent messages and everything else', () => {
    expect(toRuntimeMessage(sdk({ type: 'assistant', parent_tool_use_id: 't9', message: { content: [{ type: 'text', text: 'x' }] } }))).toBeUndefined()
    expect(toRuntimeMessage(sdk({ type: 'user', message: { content: [] } }))).toBeUndefined()
    expect(toRuntimeMessage(sdk({ type: 'system', subtype: 'status' }))).toBeUndefined()
  })
})
