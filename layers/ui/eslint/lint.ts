import { ESLint } from 'eslint'

// Loading the full Nuxt config is slow, so one instance is kept per settings value.
const instances = new Map<string, ESLint>()

/**
 * Lints a snippet with the repository's real eslint.config.mjs, as if it lived at `filePath`,
 * and returns the messages of one rule. Proves the rule, its registration, `files` and `ignores` together.
 * Needs the generated `.nuxt/eslint.config.mjs` (`nuxt prepare`, run by `pnpm install`).
 */
/** Loads the config up front, so a slow first load counts against a hook timeout, not a test's. */
export const LOAD_TIMEOUT_MS = 120_000
export const warmUp = (settings?: Record<string, unknown>) => lintAs('layers/x/app/a.ts', '', '', settings)

export async function lintAs(filePath: string, code: string, ruleId: string, settings?: Record<string, unknown>) {
  const key = JSON.stringify(settings ?? null)
  let eslint = instances.get(key)
  if (!eslint) {
    eslint = new ESLint({ cwd: process.cwd(), overrideConfig: settings ? { settings } : undefined })
    instances.set(key, eslint)
  }
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).filter(message => message.ruleId === ruleId)
}
