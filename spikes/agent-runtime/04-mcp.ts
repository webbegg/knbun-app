// S5: the agent calls a knbun tool served in-process through an SDK MCP server.
// zod is the SDK's peer and no longer an app dependency: `pnpm add -D zod @modelcontextprotocol/sdk`
// before re-running (see docs/research/agent-runtime-spike.md).
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { runAgent, summary, writeReport } from './runtime.ts'

// Read from the installed SDK's type declarations (sdk.d.ts):
//   tool<Schema extends AnyZodRawShape>(...)                     line 11230
//   type AnyZodRawShape = ZodRawShape | ZodRawShape_2             line 135
//   import type { ZodRawShape as ZodRawShape_2 } from 'zod/v4'   line 17
// zod 3 shapes are also accepted (line 16); the peer dependency is zod ^4.
const SCHEMA_LIBRARY = 'zod4'
const SCHEMA_SOURCE = 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts:135'

const findings: Array<{ title: string, body: string }> = []

const knbun = createSdkMcpServer({
  name: 'knbun',
  version: '0.0.0',
  tools: [
    tool(
      'record_finding',
      'Record one research finding in knbun.',
      { title: z.string(), body: z.string() },
      async ({ title, body }) => {
        findings.push({ title, body })
        return { content: [{ type: 'text', text: `Recorded finding ${findings.length}.` }] }
      }
    )
  ]
})

const report = await runAgent({
  prompt: 'Use the record_finding tool exactly once to record a finding titled "spike" with the body "MCP works". Then reply with done.',
  tools: [],
  allowedTools: ['mcp__knbun__record_finding'],
  mcpServers: { knbun },
  maxTurns: 4
})

const path = writeReport('mcp', {
  ...summary(report),
  handlerCalls: findings.length,
  findings,
  schemaLibrary: SCHEMA_LIBRARY,
  schemaSource: SCHEMA_SOURCE
})
console.error(`wrote ${path}: ${report.resultSubtype}, handlerCalls=${findings.length}`)
