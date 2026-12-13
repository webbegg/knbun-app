import type { McpHandler } from './handler'

export const PROTOCOL_VERSION = '2025-06-18'

/** A JSON-RPC POST to /mcp as an MCP client sends it (both media types accepted). */
export function mcpRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body)
  })
}

export const initializeMessage = (id: number | string = 1, protocolVersion = PROTOCOL_VERSION) => ({
  jsonrpc: '2.0',
  id,
  method: 'initialize',
  params: { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '0' } }
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read arbitrary tool JSON
export interface ToolResult { isError: boolean, text: string, json: () => any }

/**
 * A minimal Streamable HTTP MCP client over `handle`, signed in with `token`: it opens a
 * session (initialize, then the initialized notification) and calls methods in it.
 */
export async function connectMcp(handle: McpHandler, token: string, protocol = PROTOCOL_VERSION) {
  const auth = { authorization: `Bearer ${token}` }
  const opened = await handle(mcpRequest(initializeMessage(1, protocol), auth))
  if (opened.status !== 200) {
    throw new Error(`initialize answered ${opened.status}: ${await opened.text()}`)
  }
  const sessionId = opened.headers.get('mcp-session-id')!
  const session = { ...auth, 'mcp-session-id': sessionId, 'mcp-protocol-version': protocol }
  const initialized = await handle(mcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, session))
  if (initialized.status !== 202) {
    throw new Error(`notifications/initialized answered ${initialized.status}`)
  }
  let nextId = 2

  /** Sends one request in the session (`headers` override, e.g. another token) and returns the raw response. */
  const send = (method: string, params: unknown, headers: Record<string, string> = {}) =>
    handle(mcpRequest({ jsonrpc: '2.0', id: nextId++, method, params }, { ...session, ...headers }))

  async function rpc(method: string, params: unknown = {}) {
    const response = await send(method, params)
    const body = await response.json()
    if (body.error) {
      throw new Error(`${method} failed: ${JSON.stringify(body.error)}`)
    }
    return body.result
  }

  return {
    sessionId,
    send,
    listTools: async (): Promise<{ name: string, title?: string, annotations: Record<string, unknown> }[]> => (await rpc('tools/list')).tools,
    async call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
      const result = await rpc('tools/call', { name, arguments: args })
      const text: string = result.content[0]?.text ?? ''
      return { isError: result.isError ?? false, text, json: () => JSON.parse(text) }
    }
  }
}
