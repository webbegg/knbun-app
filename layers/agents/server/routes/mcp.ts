// The MCP endpoint (Streamable HTTP): bearer tokens only, served by Effect's McpServer.
// See `makeMcpHandler` in layers/agents/server/mcp/handler.ts.
export default defineEventHandler(event => useMcpHandler()(toWebRequest(event), { ip: requestIp(event) }))
