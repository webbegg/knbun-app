# knbun

A fast, keyboard-first issue tracker with a command palette, list and board views, and an MCP server so AI agents can work in it too.

[![CI](https://github.com/webbegg/knbun-app/actions/workflows/ci.yml/badge.svg)](https://github.com/webbegg/knbun-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Nuxt 4](https://img.shields.io/badge/Nuxt-4-00DC82?logo=nuxt&logoColor=white)](https://nuxt.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

![knbun issue list](docs/screenshots/issues.png)

## Why

I wanted to see how far a Linear-style experience (dense, calm, driven by the keyboard) could go in a small open codebase. knbun pairs that UX with a layered architecture, where each bounded context is its own Nuxt layer with framework-free use-cases, and with an API that agents can use as first-class workspace members.

The UX study behind it is in [`docs/research/linear-ux-architecture.md`](docs/research/linear-ux-architecture.md). It is a design study of Linear's public UX patterns; no Linear code or assets are used.

## Features

- **Issues** with team-scoped numbering (`ENG-42`), workflow states, priorities, assignees, labels, sub-issues, Markdown descriptions, comments and an activity timeline.
- **List and board views** per team, with filters, grouping, ordering and visible-property options. Each team's view is remembered in the browser.
- **Keyboard and command palette**: `J`/`K` navigation, peek, multi-select, single-key pickers, undo, and a palette that features contribute commands to.
- **Projects** with status, lead, members, milestones, progress, health and project updates.
- **Teams and workspaces**: multiple workspaces, teams with their own workflow states, members, roles (owner, admin, member) and invite links.
- **Boards**: infinite canvases, as in Milanote, for notes, to-dos and columns linked with lines, for the workspace or a project. Pan, zoom, drag, snap, undo, live in every open tab (`g-b`). Reference cards point at issues, documents and ideas and stay up to date; a note can be promoted to a document. Agents read boards, search their cards and add notes and references over MCP, and see the relevant boards in their briefing.
- **Trash**: deleted issues can be restored for 30 days.
- **Accounts**: email and password signup, email verification, change email, sealed-cookie sessions, rate-limited signup and login.
- **Agents (MCP)**: agent members with API tokens and an MCP server at `/mcp`.
- **Live updates**: changes show up in open tabs through server-sent events.

## Screenshots

![Issue detail](docs/screenshots/issue.png)

An issue with its properties, Markdown description and comments.

![Command menu](docs/screenshots/command-menu.png)

The command menu (`⌘/Ctrl K`) lists every action with its single-key shortcut.

![Project page](docs/screenshots/project.png)

A project with progress, milestones and status updates.

## Tech stack

- [Nuxt 4](https://nuxt.com) (client-only SPA plus a Nitro API) and [Nuxt UI v4](https://ui.nuxt.com), Tailwind CSS 4
- TypeScript and [Effect](https://effect.website): the server (HttpApi, services and layers, use-cases), every schema, and the SPA's typed API client
- [Drizzle ORM](https://orm.drizzle.team) on libsql (a local SQLite file, or Turso)
- Pinia and Pinia Colada for client state and data fetching
- [Model Context Protocol](https://modelcontextprotocol.io) through Effect's `McpServer`
- Vitest for tests, ESLint (`@nuxt/eslint`) for linting, GitHub Actions for CI

## Quick start

Prerequisites: Node.js `^22.18.0` or `>=24.11.0` (CI runs Node 24) and [pnpm](https://pnpm.io) (the version is pinned in `packageManager`).

```bash
pnpm install

# The server refuses to start without a session password (32+ characters).
echo "NUXT_SESSION_PASSWORD=$(openssl rand -base64 32)" > .env

pnpm dev          # http://localhost:3000, migrations apply on first request
```

`pnpm dev` creates a verified test account on startup, if it doesn't exist: sign in as `dev@knbun.local` with password `knbun-dev`, and you land in its `Dev` workspace. Production builds never create it. You can also create an account on the signup page and follow the onboarding to make a workspace. With no email key set, dev prints each email (and its link) to the server log. Other settings are covered below under [Database](#database), [Email](#email) and [Rate limits](#rate-limits).

## Scripts

| Script | What it does |
|---|---|
| `pnpm dev` | Start the dev server on http://localhost:3000 |
| `pnpm build` | Build for production (`nuxt build`) |
| `pnpm preview` | Preview the production build locally |
| `pnpm lint` | Lint with ESLint |
| `pnpm typecheck` | Type-check with `nuxt typecheck` |
| `pnpm test` | Run the Vitest suite |
| `pnpm db:generate` | Generate SQL migrations from the Drizzle schemas |
| `pnpm postinstall` | Runs `nuxt prepare` automatically after install |

## Architecture

Each bounded context is a [Nuxt layer](https://nuxt.com/docs/4.x/guide/going-further/layers) in `layers/`, auto-registered:

| Layer | Owns | Depends on |
|---|---|---|
| `core` | DB connection and migrations, domain error → HTTP mapping, Pinia Colada, event bus and server-sent event streams, mail, rate limiting | — |
| `ui` | Design tokens, theme, `focus` layout, command palette and shortcut registry | core |
| `auth` | Accounts, password login, email verification, sealed-cookie sessions, API tokens | core |
| `workspace` | Workspaces, teams, workflow states, the app shell | core, ui, auth |
| `issues` | Issues (`ENG-42` numbering), property pickers, the team list and board with filters and display options, the issue page with sub-issues, comments and activity, trash | core, ui, auth, workspace |
| `agents` | Agent members, their tokens, and the MCP server at `/mcp` | core, ui, auth, workspace, issues, projects |
| `members` | Invites, the members page, roles and removal | core, ui, auth, workspace |
| `teams` | Creating teams and choosing who is in them | core, ui, auth, workspace, issues |
| `labels` | The labels settings page (issues show and set labels) | core, ui, auth, workspace, issues |
| `projects` | The projects list and project pages: milestones, members, updates and health | core, ui, auth, workspace, issues |
| `boards` | Boards: the canvas, its cards (note, to-do, column, line, board, reference), batched ops with revisions, trash and purge, card search and backlinks, the boards pages and the project's Boards section | core, ui, auth, workspace (reads issues, docs and ideas tables for references) |

Inside a domain layer:

```
shared/                 domain rules and schemas (pure TS, used by client and server)
server/db/schema.ts     the layer's tables
server/domain/ports.ts  repository interfaces
server/infrastructure/  Drizzle implementations
server/usecases/        application logic (framework-free, unit-tested)
shared/api.ts           the layer's HttpApi group: endpoints, payload and success schemas
server/http/            HttpApi handlers: decoded request → use-case → response
app/                    pages, components, queries, command contributions
```

Conventions:
- Import across layers with `#layers/<name>/...`, never with `~/`, which resolves to the root project.
- Use-cases fail with the tagged errors in `#layers/core/shared/errors` (`NotFound`, `Conflict`, …). Handlers answer them with `respondErrors`, which maps each to its HTTP status.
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

Tools: `get_workspace`, `list_issues`, `get_issue`, `next_task`, `create_issue`, `update_issue`, `delete_issue`, `restore_issue`, `add_comment`, `get_project` and `post_project_update`. They take names rather than ids: team keys, `AR-12`, "In Progress", "High", a member's name or "me". A mistake comes back with the valid options. Agents' changes go through the same use-cases as people's, so they are permission-checked, recorded in the activity under the agent's name, and shown live in open tabs.

Revoking a token or removing the agent cuts access at once. `/mcp` only accepts bearer tokens and the rest of the API only accepts session cookies, so neither can stand in for the other.

## Keyboard (team issues)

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

## Configuration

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

### knbun's own agent

knbun can run Claude itself, in the knbun process, for chats and research (Settings › Agents › Built-in agent). Each run calls this server's own `/mcp` with a short session token, reads the project's code from a local checkout, and is capped per run, per workspace per day, and at 3 runs per process.

- `NUXT_AGENT_SECRET`: at least 32 characters; encrypts a stored Anthropic API key. Without it only this computer's Claude login (`claude` signed in) works. Changing it makes a stored key unusable: enter it again.
- `NUXT_AGENT_MCP_URL`: how runs reach this server's `/mcp`, a loopback URL. By default `http://localhost:<PORT or NITRO_PORT or 3000>/mcp`. Under `pnpm dev --port N` no `PORT` reaches the server, so set it to `http://localhost:N/mcp`.
- `NUXT_AGENT_REPOS_DIR`: where project checkouts go; default `~/.cache/knbun/repos`. Checkouts use this computer's own Git credentials.
- `NUXT_AGENT_CLAUDE_PATH`: the SDK's native `claude` binary. By default it is found in this app's `node_modules` from the directory the server runs in, so run `node .output/server/index.mjs` from the repository (the build doesn't copy the 300 MB binary).

### Live updates

Each open tab keeps one server-sent event stream (`/api/workspaces/:slug/events`). Two things follow:

- Serve over HTTP/2 in production. Over HTTP/1.1 (like `pnpm dev`) browsers allow about 6 connections per host across all tabs, so with 6+ tabs open on a workspace, API requests stall.
- Events go through an in-process bus, so run a single server instance. Several instances would need a shared broker (Redis, Postgres `LISTEN`) behind the same `EventBus` interface.

## Testing

```bash
pnpm test         # domain, use-case and HTTP tests (in-memory libsql)
pnpm lint
pnpm typecheck
```

Tests live next to the code as `layers/**/*.test.ts` and run in plain Node with Vitest. Use-cases are framework-free, so most tests run against an in-memory libsql database with the real migrations applied. CI runs lint, typecheck and tests on every push.

## License

[MIT](LICENSE). The project started from the Nuxt UI template; see the license file for both copyright lines.
