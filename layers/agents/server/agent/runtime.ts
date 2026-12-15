import { Context, Data } from 'effect'
import type { Stream } from 'effect'
import type { AgentModel } from '../../shared/agent-settings'

/**
 * What one run of knbun's own agent is given (S5). The live adapter (T5) maps it onto the
 * Claude Agent SDK's `query`, always with `settingSources: []` and `permissionMode: 'dontAsk'`.
 */
export interface RuntimeOptions {
  readonly prompt: string
  readonly systemPrompt?: string
  readonly cwd: string
  readonly model: AgentModel
  /** The built-in tools the agent may see. */
  readonly tools: readonly string[]
  /** The tools it may call without asking; anything else is denied. */
  readonly allowedTools: readonly string[]
  readonly mcpServers?: Readonly<Record<string, { readonly type: 'http', readonly url: string, readonly headers: Readonly<Record<string, string>> }>>
  readonly maxTurns: number
  readonly maxBudgetUsd: number
  /** The child process's whole environment (D6: an allowlist). */
  readonly env: Readonly<Record<string, string>>
  /** The SDK session to continue (a chat's follow-up, D9). */
  readonly resume?: string
  /** Asked before every tool call, even a pre-approved one; a denial wins (S5 path guard). */
  readonly preToolUse?: (tool: string, input: unknown) => Promise<ToolDecision>
  /**
   * A coding run's sandbox (M6 S3, D2): Bash runs only inside it, or the run does not start.
   * Paths may start with `~/`.
   */
  readonly sandbox?: RuntimeSandbox
}

export interface RuntimeSandbox {
  /** The only places a command may write. */
  readonly allowWrite: readonly string[]
  /** What a command may not read (credentials, knbun's own data)... */
  readonly denyRead: readonly string[]
  /** ...except these, inside them. */
  readonly allowRead: readonly string[]
  /** The only hosts a command may reach. */
  readonly allowedDomains: readonly string[]
}

export type ToolDecision = { readonly allow: true } | { readonly allow: false, readonly reason: string }

export type RuntimeContent
  = | { readonly type: 'text', readonly text: string }
    | { readonly type: 'tool_use', readonly id: string, readonly name: string, readonly input: unknown }

export type RuntimeResultSubtype = 'success' | 'error_max_turns' | 'error_max_budget_usd' | 'error_during_execution' | 'error_max_structured_output_retries'

/**
 * The SDK's messages, reduced to what knbun records. An assistant `error` is the SDK's
 * assistant-message error (e.g. `authentication_failed`); `rate_limit` is a rejected
 * rate-limit event only (the SDK's `allowed` ones are dropped).
 */
export type RuntimeMessage
  = | { readonly type: 'init', readonly sessionId: string, readonly apiKeySource: string }
    | { readonly type: 'assistant', readonly content: readonly RuntimeContent[], readonly error?: string }
    | { readonly type: 'rate_limit', readonly message: string }
    /** The main agent's tool results: a coding session's setup reads its command's (M6 S4). */
    | { readonly type: 'tool_results', readonly results: readonly { readonly toolUseId: string, readonly isError: boolean, readonly text: string }[] }
    | {
      readonly type: 'result'
      readonly subtype: RuntimeResultSubtype
      /** The final text, on success. */
      readonly result?: string
      readonly costUsd: number
      readonly turns: number
      readonly durationMs: number
      readonly errors: readonly string[]
    }

/** The runtime could not start or broke off (not a run that ended with an error result). */
export class RuntimeFailed extends Data.TaggedError('RuntimeFailed')<{ readonly message: string }> {}

/**
 * Runs the agent. Interrupting the stream aborts the run (a timeout, a person's Stop, a
 * revoke). The live implementation wraps the SDK; tests use `scriptedRuntime`.
 */
export class AgentRuntime extends Context.Service<AgentRuntime, {
  readonly run: (options: RuntimeOptions) => Stream.Stream<RuntimeMessage, RuntimeFailed>
}>()('knbun/agents/AgentRuntime') {}

const RUNTIME_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR'] as const

/**
 * The child's environment (D6): only `PATH`, `HOME`, `LANG` and `TMPDIR`, plus the decrypted
 * key in `apiKey` mode, so a stray `ANTHROPIC_API_KEY` in knbun's own env is never used.
 */
export function runtimeEnv(apiKey: string | undefined, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of RUNTIME_ENV) {
    const value = source[key]
    if (value !== undefined) env[key] = value
  }
  if (apiKey !== undefined) env.ANTHROPIC_API_KEY = apiKey
  return env
}
