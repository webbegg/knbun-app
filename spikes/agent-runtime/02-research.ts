// S3: read-only research over the project checkout with Read, Grep and Glob.
import { checkoutClean, checkoutHead, ensureCheckout } from './checkout.ts'
import { runAgent, summary, writeReport } from './runtime.ts'

const cwd = ensureCheckout()

const report = await runAgent({
  prompt: 'Where are the workflow states of a team defined and which state types exist? Cite file paths.',
  cwd,
  tools: ['Read', 'Grep', 'Glob'],
  maxTurns: 15
})

const path = writeReport('research', {
  ...summary(report),
  checkout: cwd,
  checkoutHead: checkoutHead(),
  checkoutClean: checkoutClean()
})
console.error(`wrote ${path}: ${report.resultSubtype}, tools=${report.toolCalls.join(',')}`)
