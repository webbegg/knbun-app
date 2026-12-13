# MCP sessions across restarts and instances

Status: open, needs a decision. Written 2026-12-13, after the Effect migration (D23).

## Today

`/mcp` runs Effect's `McpServer.layerHttp` (effect 4.2.1) with in-memory sessions. `makeMcpHandler` keeps the session owners in memory too.

- **Bounds:** at most 1000 bindings, 16 per user.
- **Restart:** every session is lost, and its next request gets `404 Session not found`.
- **More than one instance:** a request reaching an instance that did not open the session also gets 404. Running more than one instance therefore needs sticky routing on `Mcp-Session-Id`.

## How bad a restart is

The MCP transport spec says a client that gets 404 for a request carrying `Mcp-Session-Id` MUST start a new session with a fresh `initialize`. A compliant client therefore recovers by itself: one extra round trip, and the request that hit the 404 must be retried. Nothing is stored in a session that the app needs: tools act as the token's user, and all state lives in the database.

What a restart actually breaks:
- Clients that don't follow the spec. They surface the 404 to the user instead of re-initializing.
- A tool call in flight when the server stops. This happens with any restart, sessions or not.

## Options

1. **Keep it (recommended for now).** Run one instance, which knbun already assumes: SQLite and in-memory rate limiters work the same way. Document that a restart costs MCP clients one re-initialize. No code.
2. **Also offer the sessionless revision `2026-07-28`.** Add `McpProtocol.v2026_07_28` to `MCP_PROTOCOLS`. Clients that negotiate it hold no session, so restarts and extra instances don't affect them. Older clients keep sessions as today.
   - **Cost:** one more protocol to test (the D23 suite runs per revision). It is marked `unstable` in effect.
   - **Limit:** it only helps once clients speak 2026-07-28.
3. **Persist sessions (in the database or Redis).** Effect's stateful runtime keeps sessions in a private `Map` (`internal/mcpStatefulRuntime.ts`) and has no store interface. This would mean replacing McpServer's HTTP transport or forking it. Not worth it while option 1 or 2 covers the need.

## Trigger to revisit

Revisit this when knbun needs a second server instance, or when the agents in use speak `2026-07-28`. Then take option 2, and keep sticky routing for older clients.
