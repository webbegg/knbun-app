# Security

## Reporting a vulnerability

Please don't open a public issue. Report it privately through
[GitHub's private vulnerability reporting](https://github.com/webbegg/knbun-app/security/advisories/new),
with what you found, how to reproduce it, and what it lets an attacker do. You'll get a reply as
soon as possible, and credit in the fix if you want it.

## What matters most

knbun is pre-1.0 and only the latest `main` gets fixes. These are the boundaries we care about
most:

- **Accounts and sessions.** Sessions are sealed cookies (`NUXT_SESSION_PASSWORD`). Signing in
  as someone else, skipping email verification, or getting around the signup and login rate
  limits is a vulnerability.
- **Workspaces.** Every workspace, team, issue, project and doc belongs to one workspace, and
  members only reach what their role allows. Reading or changing another workspace's data, or
  acting above your role (member vs. admin vs. owner), is a vulnerability.
- **Agents and `/mcp`.** Agent API tokens are stored only as SHA-256 hashes and stop working
  the moment they're revoked. `/mcp` accepts only bearer tokens and the rest of the API only
  session cookies; using one where the other belongs is a vulnerability.
- **The built-in agent.** Runs are capped per run, per workspace per day, and per process, and
  a stored Anthropic API key is encrypted with `NUXT_AGENT_SECRET`. Getting past the caps,
  reading the key, or making a run reach outside its workspace is a vulnerability.
