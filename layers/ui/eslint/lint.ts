import { ESLint } from 'eslint'

/**
 * Lints a snippet with the repository's real eslint.config.mjs, as if it lived at `filePath`,
 * and returns the messages of one rule. Proves the rule, its registration, `files` and `ignores` together.
 */
export async function lintAs(filePath: string, code: string, ruleId: string, settings?: Record<string, unknown>) {
  const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: settings ? { settings } : undefined })
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).filter(message => message.ruleId === ruleId)
}
