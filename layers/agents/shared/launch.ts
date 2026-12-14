import type { ExternalSessionTool } from './sessions'

/**
 * The command "Open session" copies (M2 S7, D9): it starts the tool for one run, connected
 * to knbun's MCP server with the session token, and asks it to read its briefing first.
 * Nothing is written to the tool's own config. The prompt is fixed text plus ids knbun
 * made, never text a person wrote. Sources: docs/research/agent-workbench.md, "M2 launch
 * commands".
 */

export type LaunchTarget = { kind: 'issue', identifier: string } | { kind: 'project' }

/**
 * The one-run server's name: not "knbun", which people save with a regular agent token
 * (Settings › Agents); with the same name, one would shadow the other.
 */
export const SESSION_SERVER = 'knbun_session'

/**
 * The tools a launch command pre-approves: they only report on this one session. Named one by
 * one, never the whole server: a session token reaches every knbun tool, and the rest must ask.
 */
export const SESSION_TOOL_NAMES = ['get_session_context', 'post_session_activity', 'attach_artifact', 'complete_session'] as const

const IDENTIFIER = /^[A-Z][A-Z0-9]*-\d+$/

/** `text` as one POSIX shell word, whatever it holds. */
export function shellQuote(text: string): string {
  return `'${text.replaceAll('\'', '\'\\\'\'')}'`
}

function prompt(sessionId: string, target: LaunchTarget): string {
  const what = target.kind === 'issue' && IDENTIFIER.test(target.identifier) ? `knbun issue ${target.identifier}` : 'knbun'
  return `You are working on ${what} in knbun session ${sessionId}. First call get_session_context with no arguments on the ${SESSION_SERVER} MCP server (your connection already names the session): it is your briefing. `
    + `Use that server for the session: report as you go with post_session_activity, attach what you make with attach_artifact, and finish with complete_session.`
}

export function launchCommand(tool: ExternalSessionTool, { origin, token, sessionId, target }: {
  origin: string
  token: string
  sessionId: string
  target: LaunchTarget
}): string {
  const url = `${origin}/mcp`
  const ask = shellQuote(prompt(sessionId, target))
  if (tool === 'codex') {
    // Codex reads a streamable HTTP server's bearer token from an environment variable;
    // -c values are TOML, and a JSON string is a valid TOML basic string.
    return [
      `KNBUN_SESSION_TOKEN=${shellQuote(token)} codex`,
      '-c', shellQuote(`mcp_servers.${SESSION_SERVER}.url=${JSON.stringify(url)}`),
      '-c', shellQuote(`mcp_servers.${SESSION_SERVER}.bearer_token_env_var="KNBUN_SESSION_TOKEN"`),
      ...SESSION_TOOL_NAMES.flatMap(name => ['-c', shellQuote(`mcp_servers.${SESSION_SERVER}.tools.${name}.approval_mode="approve"`)]),
      ask
    ].join(' ')
  }
  const config = { mcpServers: { [SESSION_SERVER]: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }
  // --mcp-config and --allowedTools take several values, so `--` ends them; else the prompt is read as one.
  const allowed = SESSION_TOOL_NAMES.map(name => `mcp__${SESSION_SERVER}__${name}`).join(' ')
  return `claude --mcp-config ${shellQuote(JSON.stringify(config))} --allowedTools ${shellQuote(allowed)} -- ${ask}`
}
