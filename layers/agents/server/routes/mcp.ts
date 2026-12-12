import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { DomainError } from '#layers/core/shared/errors'
import { createKnbunMcpServer } from '#layers/agents/server/mcp/server'

const jsonRpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

/**
 * The MCP endpoint (Streamable HTTP, stateless): every request carries its bearer
 * token and gets a fresh server that acts as the token's user, so there is no
 * session state to share between instances.
 */
export default defineEventHandler(async (event) => {
  // Stateless: no server-initiated stream (GET) and no session to end (DELETE).
  if (event.method !== 'POST') {
    return jsonRpcError(405, 'Method not allowed', { allow: 'POST' })
  }
  await ensureDbReady()

  let userId: string
  try {
    userId = await requireTokenUserId(event)
  } catch (error) {
    if (error instanceof DomainError) {
      return jsonRpcError(401, error.message, { 'www-authenticate': 'Bearer realm="knbun"' })
    }
    console.error('[mcp] authentication failed', error)
    return jsonRpcError(500, 'Internal error')
  }

  const server = createKnbunMcpServer({ userId, issues: useIssueDeps(event), projects: useProjectDeps(event) })
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await transport.handleRequest(toWebRequest(event))
  } finally {
    // JSON responses are complete when handleRequest returns, so the per-request server can go.
    await server.close()
  }
})
