import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { launchCommand, SESSION_TOOL_NAMES, shellQuote } from './launch'

const token = 'knbun_ABCdef0123456789abcdefABCDEF0123456789xyz'
const base = { origin: 'http://localhost:3000', token, sessionId: '56de80e4-ab0b-44de-b81a-7720d3c8bb98' }

/** The arguments a POSIX shell would pass for `command`, read back with printf. */
function argsOf(command: string): string[] {
  const out = execFileSync('sh', ['-c', `set -- ${command.replace(/^[A-Z_]+=\S+ /, '')}; for a in "$@"; do printf '%s\\0' "$a"; done`], { encoding: 'utf8' })
  return out.split('\0').slice(0, -1)
}

describe('launchCommand (S7)', () => {
  it('starts Claude Code with a one-run MCP config, its tools pre-approved, and a fixed prompt after --', () => {
    const command = launchCommand('claude-code', { ...base, target: { kind: 'issue', identifier: 'ACM-12' } })
    // --mcp-config and --allowedTools take several values: without `--` Claude Code reads the prompt as one of them.
    const [program, flag, config, allowFlag, allowed, separator, prompt, ...extra] = argsOf(command)
    expect([program, flag, allowFlag, separator]).toEqual(['claude', '--mcp-config', '--allowedTools', '--'])
    // The four session tools by name: a session token also reaches every other knbun tool
    // (issue writes, deletes), and those must still ask.
    expect(allowed!.split(' ')).toEqual([
      'mcp__knbun_session__get_session_context',
      'mcp__knbun_session__post_session_activity',
      'mcp__knbun_session__attach_artifact',
      'mcp__knbun_session__complete_session'
    ])
    expect(extra).toEqual([])
    // Its own server name, so it can't clash with a saved "knbun" server using a regular agent token.
    expect(JSON.parse(config!)).toEqual({ mcpServers: { knbun_session: { type: 'http', url: 'http://localhost:3000/mcp', headers: { Authorization: `Bearer ${token}` } } } })
    expect(prompt).toContain('knbun_session')
    // Codex passed the session id it read in the prompt as an argument, which the tool refuses.
    expect(prompt).toContain('get_session_context with no arguments')
    expect(prompt).toContain('ACM-12')
    expect(prompt).toContain(base.sessionId)
    expect(prompt).toContain('get_session_context')
  })

  it('starts Codex with -c overrides, its session tools pre-approved, and the token in an environment variable', () => {
    const command = launchCommand('codex', { ...base, target: { kind: 'issue', identifier: 'ACM-12' } })
    expect(command.startsWith(`KNBUN_SESSION_TOKEN=${shellQuote(token)} codex `)).toBe(true)
    const [program, ...rest] = argsOf(command)
    expect(program).toBe('codex')
    expect(rest.slice(0, 4)).toEqual([
      '-c', 'mcp_servers.knbun_session.url="http://localhost:3000/mcp"',
      '-c', 'mcp_servers.knbun_session.bearer_token_env_var="KNBUN_SESSION_TOKEN"'
    ])
    // Per tool, never the server default: other knbun tools must still ask.
    expect(rest.slice(4, 12)).toEqual(SESSION_TOOL_NAMES.flatMap(name => ['-c', `mcp_servers.knbun_session.tools.${name}.approval_mode="approve"`]))
    expect(rest.join(' ')).not.toContain('default_tools_approval_mode')
    expect(rest).toHaveLength(13)
    expect(rest[12]).toContain('get_session_context')
  })

  it('puts the token in the command exactly once', () => {
    for (const tool of ['claude-code', 'codex'] as const) {
      expect(launchCommand(tool, { ...base, target: { kind: 'project' } }).split(token)).toHaveLength(2)
    }
  })

  it('names only the session for a project, never its name, and drops an identifier that isn\'t one', () => {
    const project = argsOf(launchCommand('claude-code', { ...base, target: { kind: 'project' } })).at(-1)!
    expect(project).toContain(base.sessionId)
    expect(project).not.toMatch(/issue [A-Z]/)
    const odd = argsOf(launchCommand('claude-code', { ...base, target: { kind: 'issue', identifier: 'ACM-1; rm -rf ~' } })).at(-1)!
    expect(odd).not.toContain('rm -rf')
  })

  it('cannot be broken out of by quotes, $ or backticks in the origin', () => {
    for (const origin of ['http://a\'b.test', 'http://a"b.test', 'http://$(id).test', 'http://`id`.test', 'http://a\\b.test']) {
      for (const tool of ['claude-code', 'codex'] as const) {
        const args = argsOf(launchCommand(tool, { ...base, origin, target: { kind: 'issue', identifier: 'ACM-12' } }))
        expect(args[0]).toBe(tool === 'codex' ? 'codex' : 'claude')
        expect(args).toHaveLength(tool === 'codex' ? 14 : 7)
        if (tool === 'claude-code') {
          expect(JSON.parse(args[2]!).mcpServers.knbun_session.url).toBe(`${origin}/mcp`)
        } else {
          expect(args[2]).toBe(`mcp_servers.knbun_session.url=${JSON.stringify(`${origin}/mcp`)}`)
        }
      }
    }
  })
})

describe('shellQuote', () => {
  it('quotes anything as one argument', () => {
    for (const text of ['plain', 'it\'s', '"x"', '$HOME', '`id`', 'a\nb', '']) {
      expect(argsOf(`printf ${shellQuote(text)}`)[1]).toBe(text)
    }
  })
})
