// S1, S2: a subscription-login run with no API key, streamed as it arrives.
import { runAgent, summary, writeReport } from './runtime.ts'

const report = await runAgent({
  prompt: 'Reply with exactly: pong',
  tools: [],
  maxTurns: 1
})

const path = writeReport('auth', summary(report))
console.error(`wrote ${path}: ${report.resultSubtype}, apiKeySource=${report.apiKeySource}`)
