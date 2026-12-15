import { isIP } from 'node:net'
import { Schema, SchemaIssue } from 'effect'

// A repo's `knbun.json` (M6 S4, D4): the commands that set a working copy up and test it, and
// the extra hosts its sandboxed commands may reach. Read from the working copy at start.

export const SETUP_COMMANDS_MAX = 5
export const TEST_COMMANDS_MAX = 5
export const COMMAND_MAX = 500
export const NETWORK_HOSTS_MAX = 20

/** Hosts every coding session may reach: the main package registries (M6 S4). */
export const DEFAULT_ALLOWED_HOSTS = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'proxy.golang.org'] as const

const Command = Schema.String.check(
  Schema.isMinLength(1, { message: 'a command is not empty' }),
  Schema.isMaxLength(COMMAND_MAX, { message: `a command is at most ${COMMAND_MAX} characters` })
)

/** A DNS host name, optionally with a leading `*.`; never an IP address, localhost or a URL. */
const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
const Host = Schema.String.check(Schema.makeFilter(
  (host: string) => (HOST.test(host) && isIP(host) === 0) || `"${host}" is not a host name (like registry.yarnpkg.com, or *.example.com)`
))

const KnbunJson = Schema.Struct({
  setup: Schema.optionalKey(Schema.Array(Command).check(Schema.isMaxLength(SETUP_COMMANDS_MAX, { message: `at most ${SETUP_COMMANDS_MAX} commands` }))),
  test: Schema.optionalKey(Schema.Array(Command).check(Schema.isMaxLength(TEST_COMMANDS_MAX, { message: `at most ${TEST_COMMANDS_MAX} commands` }))),
  network: Schema.optionalKey(Schema.Array(Host).check(Schema.isMaxLength(NETWORK_HOSTS_MAX, { message: `at most ${NETWORK_HOSTS_MAX} hosts` })))
})

export interface KnbunConfig {
  setup: string[]
  test: string[]
  network: string[]
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** The file's text (null when the repo has none) as a config, or why it can't be used, naming the field. */
export function parseKnbunJson(text: string | null): { ok: true, config: KnbunConfig } | { ok: false, error: string } {
  if (text === null) {
    return { ok: true, config: { setup: [], test: [], network: [] } }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'knbun.json is not valid JSON' }
  }
  const decoded = Schema.decodeUnknownExit(KnbunJson)(raw, { errors: 'all', onExcessProperty: 'error' })
  if (decoded._tag === 'Failure') {
    const issue = decoded.cause.reasons.find(r => r._tag === 'Fail')
    const message = issue && 'error' in issue && issue.error && typeof issue.error === 'object' && 'issue' in issue.error
      ? formatIssues((issue.error as { issue: SchemaIssue.Issue }).issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'knbun.json'}: ${message}`).join('; ')
      : 'knbun.json does not match its schema'
    return { ok: false, error: `knbun.json: ${message}` }
  }
  const { setup = [], test = [], network = [] } = decoded.value
  return { ok: true, config: { setup: [...setup], test: [...test], network: [...network] } }
}

/** The hosts a session's sandboxed commands may reach: the defaults plus the repo's, lowercased, once each. */
export function allowedHosts(config: KnbunConfig): string[] {
  return [...new Set([...DEFAULT_ALLOWED_HOSTS, ...config.network.map(host => host.toLowerCase())])]
}
