// S4: the turn cap and the timeout both stop a run.
import { ensureCheckout } from './checkout.ts'
import { runAgent, summary, writeReport } from './runtime.ts'

const cwd = ensureCheckout()
const tools = ['Read', 'Grep', 'Glob']

const maxTurns = await runAgent({
  prompt: 'List every Nuxt layer under layers/, then read each layer\'s nuxt.config.ts one at a time and describe what it configures.',
  cwd,
  tools,
  maxTurns: 2,
  echo: false
})

const timeout = await runAgent({
  prompt: 'Read every *.ts file under layers/ one by one and write a one-paragraph summary of each file.',
  cwd,
  tools,
  timeoutMs: 5_000,
  echo: false
})

const path = writeReport('caps', { maxTurns: summary(maxTurns), timeout: summary(timeout) })
console.error(`wrote ${path}: maxTurns=${maxTurns.resultSubtype}, timeout aborted=${timeout.aborted} in ${timeout.durationMs} ms`)
