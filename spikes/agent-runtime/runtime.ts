// M0 spike: one wrapper around the Claude Agent SDK `query()` that every
// script uses. It streams each SDK message to stdout as one JSON line and
// returns a small report that the scripts write to `out/<name>.json`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { McpServerConfig, SDKMessage } from '@anthropic-ai/claude-agent-sdk'

export const SPIKE_DIR = dirname(fileURLToPath(import.meta.url))

// D4: hard caps on every live run.
const MAX_BUDGET_USD = 0.5
const MAX_TURNS_CEILING = 15
const DEFAULT_TIMEOUT_MS = 180_000

export interface RunAgentOptions {
  prompt: string
  cwd?: string
  // D6: the only built-in tools that exist for the run; also pre-approved.
  tools: string[]
  // Extra pre-approved tool names (e.g. MCP tools), on top of `tools`.
  allowedTools?: string[]
  mcpServers?: Record<string, McpServerConfig>
  maxTurns?: number
  timeoutMs?: number
  systemPrompt?: string
  // When false, stdout streaming is suppressed (the report is still built).
  echo?: boolean
}

export interface ToolResult {
  tool: string
  text: string
  isError: boolean
}

export interface RunReport {
  apiKeySource: string | null
  model: string | null
  messageCount: number
  firstMessageMs: number | null
  assistantBeforeResult: boolean
  resultMs: number | null
  durationMs: number
  toolCalls: string[]
  toolResults: ToolResult[]
  resultSubtype: string | null
  result: string | null
  errors: string[]
  costUsd: number | null
  numTurns: number | null
  aborted: boolean
}

// D1/D6: the child gets the parent environment minus ANTHROPIC_API_KEY, so
// the run can only authenticate with the subscription login. `env` replaces
// rather than merges, so the rest of the environment is copied explicitly.
function childEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  delete env.ANTHROPIC_API_KEY
  return env
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(block => (block && typeof block === 'object' && 'text' in block ? String(block.text) : ''))
      .join('')
  }
  return ''
}

export async function runAgent(options: RunAgentOptions): Promise<RunReport> {
  const abortController = new AbortController()
  const timeout = setTimeout(() => abortController.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)

  const report: RunReport = {
    apiKeySource: null,
    model: null,
    messageCount: 0,
    firstMessageMs: null,
    assistantBeforeResult: false,
    resultMs: null,
    durationMs: 0,
    toolCalls: [],
    toolResults: [],
    resultSubtype: null,
    result: null,
    errors: [],
    costUsd: null,
    numTurns: null,
    aborted: false
  }
  const toolNamesById = new Map<string, string>()

  try {
    const stream = query({
      prompt: options.prompt,
      options: {
        cwd: options.cwd ?? SPIKE_DIR,
        model: 'sonnet',
        tools: options.tools,
        allowedTools: [...options.tools, ...(options.allowedTools ?? [])],
        permissionMode: 'dontAsk',
        settingSources: [],
        mcpServers: options.mcpServers,
        maxTurns: Math.min(options.maxTurns ?? MAX_TURNS_CEILING, MAX_TURNS_CEILING),
        maxBudgetUsd: MAX_BUDGET_USD,
        abortController,
        env: childEnv(),
        ...(options.systemPrompt ? { systemPrompt: options.systemPrompt } : {})
      }
    })

    for await (const message of stream) {
      record(message)
    }
  } catch (error) {
    if (abortController.signal.aborted) report.aborted = true
    else report.errors.push(error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timeout)
  }

  report.aborted ||= abortController.signal.aborted
  report.durationMs = elapsed()
  return report

  function record(message: SDKMessage) {
    const at = elapsed()
    report.messageCount += 1
    report.firstMessageMs ??= at
    if (options.echo !== false) process.stdout.write(`${JSON.stringify({ at, message })}\n`)

    if (message.type === 'system' && message.subtype === 'init') {
      report.apiKeySource = message.apiKeySource
      report.model = message.model
    } else if (message.type === 'assistant') {
      if (report.resultMs === null) report.assistantBeforeResult = true
      for (const block of message.message.content) {
        if (block.type === 'tool_use') {
          report.toolCalls.push(block.name)
          toolNamesById.set(block.id, block.name)
        }
      }
    } else if (message.type === 'user' && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (typeof block === 'object' && block.type === 'tool_result') {
          report.toolResults.push({
            tool: toolNamesById.get(block.tool_use_id) ?? 'unknown',
            text: toolResultText(block.content),
            isError: block.is_error === true
          })
        }
      }
    } else if (message.type === 'result') {
      report.resultMs = at
      report.resultSubtype = message.subtype
      report.costUsd = message.total_cost_usd
      report.numTurns = message.num_turns
      if (message.subtype === 'success') report.result = message.result
      else report.errors.push(...(message.errors ?? []))
    }
  }
}

export function writeReport(name: string, data: unknown): string {
  const path = join(SPIKE_DIR, 'out', `${name}.json`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
  return path
}

// Strips the bulky tool result texts from a report before it is committed.
export function summary(report: RunReport) {
  const { toolResults, ...rest } = report
  return {
    ...rest,
    toolResults: toolResults.map(({ tool, text, isError }) => ({ tool, chars: text.length, isError }))
  }
}
