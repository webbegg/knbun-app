import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Effect, Layer, Result, Stream } from 'effect'
import type { HookCallback, Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { AgentRuntime, RuntimeFailed } from './runtime'
import type { RuntimeContent, RuntimeMessage, RuntimeOptions, RuntimeSandbox } from './runtime'

// The live `AgentRuntime` over the Claude Agent SDK's `query` (D2). Not run in CI: S1's live
// checks and the T7 manual run prove it; tests use `scriptedRuntime`.

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/**
 * The SDK's native `claude` binary: `NUXT_AGENT_CLAUDE_PATH` when set, else the SDK's
 * platform package found from the app's own `node_modules` (under `cwd`). A production
 * build ships only the SDK's `sdk.mjs`, which can't find the binary from `.output` (the
 * 300 MB binary is not copied there). Undefined: let the SDK look for itself.
 */
export function claudeExecutable(configured: string, cwd: string = process.cwd()): string | undefined {
  if (configured.trim() !== '') return configured.trim()
  const binary = process.platform === 'win32' ? 'claude.exe' : 'claude'
  try {
    const sdkEntry = realpathSync(createRequire(join(cwd, 'package.json')).resolve('@anthropic-ai/claude-agent-sdk'))
    const fromSdk = createRequire(sdkEntry)
    for (const suffix of [`${process.platform}-${process.arch}`, `${process.platform}-${process.arch}-musl`]) {
      try {
        return fromSdk.resolve(`@anthropic-ai/claude-agent-sdk-${suffix}/${binary}`)
      } catch {
        // Not this variant.
      }
    }
  } catch {
    // No SDK under `cwd`.
  }
  return undefined
}

/** The SDK's options for a run: always no settings files and no prompting (anything not allowed is denied). */
export function sdkOptions(options: RuntimeOptions, abortController: AbortController, claudePath?: string): Options {
  const guard = options.preToolUse
  const preToolUse: HookCallback | undefined = guard && (async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const decision = await guard(input.tool_name, input.tool_input)
    return decision.allow
      ? {}
      : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.reason } }
  })
  return {
    cwd: options.cwd,
    model: options.model,
    tools: [...options.tools],
    allowedTools: [...options.allowedTools],
    permissionMode: 'dontAsk',
    settingSources: [],
    maxTurns: options.maxTurns,
    maxBudgetUsd: options.maxBudgetUsd,
    env: { ...options.env },
    abortController,
    ...claudePath === undefined ? {} : { pathToClaudeCodeExecutable: claudePath },
    ...options.systemPrompt === undefined ? {} : { systemPrompt: options.systemPrompt },
    ...options.resume === undefined ? {} : { resume: options.resume },
    ...options.mcpServers === undefined
      ? {}
      : { mcpServers: Object.fromEntries(Object.entries(options.mcpServers).map(([name, server]) => [name, { type: 'http' as const, url: server.url, headers: { ...server.headers } }])) },
    // A failing guard blocks the call rather than letting it through.
    ...preToolUse === undefined ? {} : { hooks: { PreToolUse: [{ hooks: [preToolUse], onFailure: 'block' as const }] } },
    ...options.sandbox === undefined ? {} : sandboxOptions(options.sandbox)
  }
}

/**
 * A coding run's sandbox (M6 S3, D2, spike items 1, 4): bubblewrap or no run at all, Bash
 * allowed only inside it and never outside, the standard credential masking, only the given
 * hosts and no local listening. The settings go over stdin, not on Claude Code's command line.
 */
function sandboxOptions(sandbox: RuntimeSandbox): Pick<Options, 'sandbox' | 'settingsDelivery'> {
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [...sandbox.allowWrite], denyRead: [...sandbox.denyRead], allowRead: [...sandbox.allowRead] },
      credentials: { preset: 'standard' },
      network: { allowedDomains: [...sandbox.allowedDomains], strictAllowlist: true, allowLocalBinding: false }
    },
    settingsDelivery: 'initialize'
  }
}

/** The SDK message as knbun records it, or undefined for the many it ignores. */
export function toRuntimeMessage(sdk: SDKMessage): RuntimeMessage | undefined {
  switch (sdk.type) {
    case 'system':
      return sdk.subtype === 'init' ? { type: 'init', sessionId: sdk.session_id, apiKeySource: sdk.apiKeySource } : undefined
    case 'assistant': {
      // Only the main agent's messages (no Task tool is offered, so there are no others).
      if (sdk.parent_tool_use_id !== null) return undefined
      const content: RuntimeContent[] = []
      for (const block of sdk.message.content) {
        if (block.type === 'text') content.push({ type: 'text', text: block.text })
        else if (block.type === 'tool_use') content.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input })
      }
      return { type: 'assistant', content, ...sdk.error === undefined ? {} : { error: sdk.error } }
    }
    case 'user': {
      // Only the main agent's tool results; a person's prompt is a string and adds nothing.
      if (sdk.parent_tool_use_id !== null || typeof sdk.message.content === 'string') return undefined
      const results = []
      for (const block of sdk.message.content) {
        if (block.type !== 'tool_result') continue
        const text = typeof block.content === 'string'
          ? block.content
          : (block.content ?? []).flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
        results.push({ toolUseId: block.tool_use_id, isError: block.is_error === true, text })
      }
      return results.length === 0 ? undefined : { type: 'tool_results', results }
    }
    case 'rate_limit_event':
      // The SDK also reports allowed and warning states; only a rejection ends the run (D8).
      return sdk.rate_limit_info.status === 'rejected'
        ? { type: 'rate_limit', message: `rejected${sdk.rate_limit_info.rateLimitType ? ` (${sdk.rate_limit_info.rateLimitType})` : ''}` }
        : undefined
    case 'result':
      return {
        type: 'result',
        subtype: sdk.subtype,
        ...sdk.subtype === 'success' ? { result: sdk.result } : {},
        costUsd: sdk.total_cost_usd,
        turns: sdk.num_turns,
        durationMs: sdk.duration_ms,
        errors: sdk.subtype === 'success' ? [] : sdk.errors
      }
    default:
      return undefined
  }
}

/**
 * Each run is one `query`. Interrupting the stream aborts it and waits for the SDK to end
 * its child process. The SDK is imported on first use, so tests never load it.
 * `claudePath` is `agent.claudePath` (NUXT_AGENT_CLAUDE_PATH), resolved once.
 */
export const liveAgentRuntime = (configured: { claudePath: string }) => Layer.sync(AgentRuntime, () => {
  let claudePath: string | undefined | null = null
  const binary = () => claudePath === null ? (claudePath = claudeExecutable(configured.claudePath)) : claudePath
  return AgentRuntime.of({ run: options => runQuery(options, binary()) })
})

const runQuery = (options: RuntimeOptions, claudePath: string | undefined) => Stream.unwrap(Effect.gen(function* () {
  const { query } = yield* Effect.tryPromise({
    try: () => import('@anthropic-ai/claude-agent-sdk'),
    catch: error => new RuntimeFailed({ message: `The Claude Agent SDK could not be loaded: ${message(error)}` })
  })
  const abortController = new AbortController()
  const run = yield* Effect.try({
    try: () => query({ prompt: options.prompt, options: sdkOptions(options, abortController, claudePath) }),
    catch: error => new RuntimeFailed({ message: message(error) })
  })
  yield* Effect.addFinalizer(() => Effect.promise(async () => {
    abortController.abort()
    run.close()
    await run.return(undefined).catch(() => {})
  }))
  return Stream.fromAsyncIterable(run, error => new RuntimeFailed({ message: message(error) })).pipe(
    Stream.filterMap((sdk) => {
      const mapped = toRuntimeMessage(sdk)
      return mapped === undefined ? Result.failVoid : Result.succeed(mapped)
    })
  )
}))
