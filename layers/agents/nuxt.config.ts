// Agents layer: workspace members that work through API tokens instead of a password,
// and (next) the MCP server they connect to. Depends on auth (tokens), workspace
// (membership), issues (the tools act on issues) and projects (project health and updates).
export default defineNuxtConfig({
  runtimeConfig: {
    agent: {
      // Where knbun's own agent keeps project checkouts (NUXT_AGENT_REPOS_DIR); empty means
      // ~/.cache/knbun/repos, and a leading ~ is expanded (`resolveReposDir`).
      reposDir: '',
      // Encrypts stored Anthropic API keys (NUXT_AGENT_SECRET, at least 32 characters). Without
      // it only this computer's Claude login works. Changing it makes stored keys unusable.
      secret: '',
      // How runs reach this server's own /mcp (NUXT_AGENT_MCP_URL): a loopback URL. Empty means
      // http://localhost:<PORT or NITRO_PORT or 3000>/mcp, read at run time. Under
      // `pnpm dev --port N` (no PORT reaches Nitro), set it to http://localhost:N/mcp.
      mcpUrl: '',
      // The Claude Agent SDK's native `claude` binary (NUXT_AGENT_CLAUDE_PATH). Empty: found in
      // this app's node_modules, from the directory the server runs in.
      claudePath: ''
    }
  }
})
