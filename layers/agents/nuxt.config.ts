// Agents layer: workspace members that work through API tokens instead of a password,
// and (next) the MCP server they connect to. Depends on auth (tokens), workspace
// (membership), issues (the tools act on issues) and projects (project health and updates).
export default defineNuxtConfig({
  runtimeConfig: {
    agent: {
      // Where knbun's own agent keeps project checkouts (NUXT_AGENT_REPOS_DIR); empty means
      // ~/.cache/knbun/repos, and a leading ~ is expanded (`resolveReposDir`).
      reposDir: ''
    }
  }
})
