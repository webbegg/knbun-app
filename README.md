# knbun

A fast, keyboard-first issue tracker. Its UX takes cues from the best modern trackers: dense, calm, command-driven.
Built with Nuxt 4 (client-only SPA plus a Nitro API), Nuxt UI v4, Drizzle and libsql.

Design study and architecture: [`docs/research/linear-ux-architecture.md`](docs/research/linear-ux-architecture.md).

## Architecture

Each bounded context is a [Nuxt layer](https://nuxt.com/docs/4.x/guide/going-further/layers) in `layers/`, auto-registered:

| Layer | Owns | Depends on |
|---|---|---|
| `core` | DB connection and migrations, domain error → HTTP mapping, Pinia Colada, event bus and server-sent event streams | — |
| `ui` | Design tokens, theme, `focus` layout, command palette and shortcut registry | core |
| `auth` | Accounts, password login, sealed-cookie sessions, API tokens | core |
| `workspace` | Workspaces, members, teams, workflow states, the app shell | core, ui, auth |
| `issues` | Issues (`ENG-42` numbering), property pickers, the team list and board with filters and display options, the issue page with sub-issues, comments and activity | core, ui, auth, workspace |
| `agents` | Agent members, their tokens, and the MCP server at `/mcp` | core, ui, auth, workspace, issues |

Inside a domain layer:

```
shared/                 domain rules and schemas (pure TS, used by client and server)
server/db/schema.ts     the layer's tables
server/domain/ports.ts  repository interfaces
server/infrastructure/  Drizzle implementations
server/usecases/        application logic (framework-free, unit-tested)
server/api/             thin HTTP handlers: validate → use-case → response
app/                    pages, components, queries, command contributions
```

Conventions:
- Import across layers with `#layers/<name>/...`, never with `~/`, which resolves to the root project.
- Use-cases throw `DomainError`s from `#layers/core/shared/errors`. API handlers wrap themselves in `defineApiHandler`, which maps those errors to HTTP status codes.
- Features add to the palette and keyboard with `registerCommands()`. They never import each other's UI.
- A new layer folder needs a dev-server restart; Nitro only registers its `server/` routes at startup.
- A new `i-lucide-*` icon name also needs a restart: the client icon bundle is scanned at startup, so a new icon renders blank until then.

## Agents (MCP)

knbun is built for AI agents to organize their work. An agent is a workspace member that connects over [MCP](https://modelcontextprotocol.io) with an API token instead of a password:

1. As a workspace owner or admin, open the command palette (`⌘/Ctrl K`) → **Manage agents and API tokens**, and create an agent. It joins every team.
2. Copy the token. It is shown once, and only its SHA-256 hash is stored.
3. Point any MCP client at `/mcp` (Streamable HTTP) with `Authorization: Bearer <token>`. For Claude Code:

   ```bash
   claude mcp add --transport http knbun http://localhost:3000/mcp --header "Authorization: Bearer knbun_…"
   ```

Tools: `get_workspace`, `list_issues`, `get_issue`, `next_task`, `create_issue`, `update_issue` and `add_comment`. They take names rather than ids: team keys, `AR-12`, "In Progress", "High", a member's name or "me". A mistake comes back with the valid options. Agents' changes go through the same use-cases as people's, so they are permission-checked, recorded in the activity under the agent's name, and shown live in open tabs.

Revoking a token or removing the agent cuts access at once. `/mcp` only accepts bearer tokens and the rest of the API only accepts session cookies, so neither can stand in for the other.

### Keyboard (team issues)

| Keys | Action |
|---|---|
| `J` / `K`, `↓` / `↑` | Move focus |
| `←` / `→` | Move focus across board columns |
| `⌘/Ctrl B` | Switch between list and board |
| `Shift V` | Display options: grouping, ordering, completed and empty groups, visible properties |
| `F` | Filter by status, priority or assignee |
| `X` | Select or deselect the focused issue |
| `Space` | Peek at the focused issue |
| `Enter` | Open the focused issue |
| `Esc` | Close peek, then clear the selection (on an issue page: back to the list) |
| `C` | New issue (`⌘/Ctrl Enter` creates it) |
| `S` / `P` / `A` | Status / priority / assignee picker for the selection or focused issue; `1`–`9` pick an option |
| `I` | Assign to me |
| `⌘/Ctrl Z` | Undo the last status, priority or assignee change (while its toast is showing) |

On the board, drag a card (or the whole selection) to another column to set its status, priority or assignee, whichever the board is grouped by. Each team's view is remembered in this browser.

On an issue page, the same `S`/`P`/`A`/`I`/`C` keys act on the open issue, `Esc` leaves an editor and then returns to the list, and `⌘/Ctrl Enter` posts a comment.

## Development

```bash
pnpm install
pnpm dev          # http://localhost:3000, migrations apply on first request
pnpm test         # domain + use-case tests (in-memory libsql)
pnpm lint
pnpm typecheck
```

### Database

- Local default: `file:.data/knbun.db`. Override with `NUXT_DB_URL` (and `NUXT_DB_AUTH_TOKEN` for Turso).
- After changing any `layers/*/server/db/schema.ts`, run `pnpm db:generate --name <change>`. That writes SQL to `layers/core/server/db/migrations`; commit it.
- The migrations folder is baked into the build as an absolute source path. When deploying elsewhere, set `NUXT_DB_MIGRATIONS_DIR` to the shipped folder.

### Sessions

Sessions are sealed cookies (`knbun-session`, see `layers/auth/server/session`), sealed with `NUXT_SESSION_PASSWORD`, which must be at least 32 characters. It is required everywhere, dev included: the server refuses to start without it. For dev, put one in `.env`, e.g. `NUXT_SESSION_PASSWORD=$(openssl rand -base64 32)`.

### Email

Signup mails a link that verifies the address, and accepting an invite needs a verified address. Email goes through [Resend](https://resend.com)'s HTTP API.

- `NUXT_MAIL_RESEND_API_KEY`: your Resend API key.
- `NUXT_MAIL_FROM`: the sender, on a domain you verified with Resend, e.g. `knbun <hello@example.com>`.
- `NUXT_APP_URL`: the public origin links point at, e.g. `https://knbun.example.com`. Required in production: it is never taken from the request's Host header.

Without an API key, dev prints each email (with its link) to the server log, and production refuses to send. Accounts that existed before verification count as verified.

### Rate limits

Signups are limited to 10 attempts per hour per address. Failed logins are limited to 10 per 15 minutes per account and address, and 50 per address. Over a limit, the API answers 429 with `Retry-After`. IPv6 addresses count per /64. The counts live in memory, so they reset when the server restarts.

- `NUXT_TRUST_PROXY=true`: set it only behind a reverse proxy that appends the client's address to `X-Forwarded-For`. Then the last entry is used. Without it, every client looks like the proxy; with it and no proxy, clients could spoof their address.

### Live updates

Each open tab keeps one server-sent event stream (`/api/workspaces/:slug/events`). Two things follow:

- Serve over HTTP/2 in production. Over HTTP/1.1 (like `pnpm dev`) browsers allow about 6 connections per host across all tabs, so with 6+ tabs open on a workspace, API requests stall.
- Events go through an in-process bus, so run a single server instance. Several instances would need a shared broker (Redis, Postgres `LISTEN`) behind the same `EventBus` interface.
