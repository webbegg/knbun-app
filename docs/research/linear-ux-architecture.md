# Linear UX/UI study → knbun-app architecture

Source: a live look at a logged-in Linear workspace (2026-12-10), measured with Chrome DevTools MCP, plus primary docs for Nuxt 4 and Nuxt UI v4. The goal is to match the **experience** (speed, density, keyboard-first, calm dark UI). We are not copying Linear's brand, logo or assets.

---

## 1. What makes Linear feel like Linear

| Principle | How it shows up |
|---|---|
| **Keyboard-first** | Every action has a shortcut. Single keys (`C` new issue, `S` status, `P` priority, `A` assign, `L` labels, `I` assign to me). Two-key sequences (`G then I` go to inbox, `O then P` open a project, `N then P` new project). `Ctrl K` palette, `/` search, `?` help, `Ctrl /` shortcut sheet, `[` `]` to toggle the sidebars. |
| **Command palette as the spine** | `Ctrl K` lists grouped commands (Issues / Projects / Documents / Views…) with shortcut hints shown on the right. It can be **scoped** (`?` opens it pre-filtered to "Help"). Every picker (status, priority…) is a small palette: a filter input on top and numeric shortcuts `1–7`. |
| **List navigation** | `J`/`K` (or arrows) move focus. `Space` peeks at an item (a floating card with a summary) without leaving the list. `Enter` opens it, `X` selects it, `Shift+Click` selects a range. `Ctrl B` toggles List ↔ Board. `Shift V` opens display options. |
| **Optimistic and instant** | There are no spinners when you change something. Loading a page shows a skeleton of the app layout (sidebar plus panel frame), never a blank screen. |
| **Density + calm** | 13px base text, 44–46px rows, very low-contrast greys, colour only for meaning (status, priority, labels), one indigo accent. |
| **Views are data** | Grouping, sub-grouping, ordering, which properties are visible, whether completed or empty groups show, List or Board: each is a saved, per-view preference. |
| **Inline property editing** | Every property chip in a row, card or detail sidebar opens the same picker. The same action can be triggered from the chip, the shortcut, the palette or the context menu. |

## 2. Layout anatomy (1912×937 viewport)

```
┌──┬───────────────┬──────────────────────────────────────────────────────┐
│R │ Sidebar 244px │ Panel (inset, rounded, bg slightly lighter)          │
│a │  Workspace ▾  │ ┌ Header 43px: breadcrumb · ☆ · ⋯   ……  [+ New issue]│
│i │  Inbox/Issues │ ├ Toolbar: pill tabs (Active|Backlog|All) … filter ⚙ ▣│
│l │  Workspace ▾  │ ├ Group header (status icon · name · count · +)      │
│48│  Your teams ▾ │ │  row: ··· ID  ◯ Title ……… chips · avatar · date    │
│px│    Team ▸ …   │ │  row (nested sub-issue, tree connector lines)      │
│  │  [What's new] │ └                                                    │
└──┴───────────────┴──────────────────────────────────────────────────────┘
```

- **Rail** (48px): workspace avatar, Home, Inbox, Agent, Search, plus help at the bottom. It can be resized from 48 to 88px.
- **Sidebar** (`--sidebar-width: 244px`): collapsible sections (Workspace, Your teams). Each team expands into Home / Issues / Projects / Views. Items can be drag-reordered.
- **Main panel**: an inset card with a margin of about 8px and rounded corners, sitting on the darker sidebar background.
- **Issue detail**: the content column is about 780px wide (title, description, sub-issues, activity). The right sidebar has Properties / Labels / Project. The header has copy actions (URL, ID, branch name).
- **Board**: columns about 322px wide, cards with an 8px radius and a 1px inset hairline shadow. Done/Canceled/Duplicate collapse into "Hidden columns" on the right.
- **Create issue**: a centred modal. Title and description, then a row of property chips (Team, Status, Priority, Assignee, Project, Labels, …). The primary button is a split button. There is an expand-to-fullscreen icon.

## 3. Design tokens (measured, dark theme)

Colours are LCH with a cool hue of 272 everywhere, which is why the greys feel blue-tinted and coherent.

| Token | Value | Use |
|---|---|---|
| bg sidebar | `#09090a` | rail and sidebar |
| bg primary | `lch(5.5% 0.4 272)` | app canvas |
| bg panel | `#121213` / `lch(7–9% 0.85 272)` | main panel, cards `lch(9.2 0.85 272)` |
| bg elevated | `lch(12.7 0.85 272)` | palette, menus, modals |
| control bg | `lch(16.7–17.6 1–1.6 272)` | pill tabs, chips |
| border | `lch(9.8 / 14.2 / 16.3 1.48 272)` | primary / secondary / tertiary |
| text | `lch(100 0 272)` · `lch(90 1.2 272)` · `lch(62 1.2 272)` · `lch(37 1.2 272)` | primary / secondary / tertiary / quaternary |
| accent | `lch(47.9 59.3 288.4)` (indigo, ≈ `#5e6ad2`) | primary button, focus ring, toggles |
| font | `Inter Variable` (also has SF Pro fallback) | weights 450 normal / 500 medium / 600 semibold |
| sizes | micro 11 · mini 12 · small 13 · regular 15 · large 18 px | rows = 13px, chips = 12px, palette = 15px |
| radius | 8px (nav items, cards), 12px (palette/modal), 9999px (tabs, chips, buttons) | |
| heights | nav item 28 · tab/chip 24–28 · row 44–46 · header 43 | |
| motion | quick 100ms · regular 250ms | |
| palette | 720×≤450, 1px border, stacked soft shadows (`0 4px 40px`, `0 3px 20px`, …) | |

The issue ID uses `letter-spacing: -0.26px` and the tertiary text colour. The title is weight 500 in the primary colour.

## 4. Mapping to Nuxt UI v4

| Linear element | Nuxt UI building block |
|---|---|
| Rail + sidebar + panel | `UDashboardGroup` → `UDashboardSidebar` (resizable, collapsible, `storage-key`) + `UDashboardPanel` |
| Header / toolbar | `UDashboardNavbar` + `UDashboardToolbar` (pill tabs = `UTabs` with the pill variant, or `UButton` group) |
| Command palette, pickers | `UCommandPalette` inside `UModal` (global), `UPopover` + `UCommandPalette` (property pickers) |
| Shortcuts | `defineShortcuts` (`meta_k`, sequences `g-i`), `extractShortcuts` from menu items, `UKbd` hints |
| Context menu | `UContextMenu` on rows and cards, built from the same action registry |
| Peek | `UPopover` (manual open) anchored to the focused row |
| Display options | `UPopover` with `USelect` / `USwitch` / toggle chips |
| Create issue | `UModal` via `useOverlay()` (fullscreen variant = `fullscreen` prop) |
| Issue description / comments | `UEditor` (TipTap) with mentions |
| Toasts | `useToast` (Linear-style undo toasts) |
| Board | custom columns + a drag-and-drop library (e.g. `vue-draggable-plus` / `@vueuse/integrations` sortable), cards = `UCard`-free plain divs styled with tokens |
| Long lists | `useVirtualList` (VueUse) or the virtualizer in TanStack Table |

The theme lives in `app.config.ts` (`ui.colors.primary = 'indigo'`, `neutral = 'zinc'`), and `main.css` overrides `--ui-bg*`, `--ui-text*`, `--ui-border*` with the LCH values above. Default to `.dark`, set `--ui-radius` and `font-sans: Inter Variable`. Component density goes through `app.config.ts` `ui.<component>.slots/variants` (smaller `size` defaults, 13px text).

## 5. Architecture: Nuxt layers as bounded contexts

```
knbun-app/
├─ nuxt.config.ts            # orchestrator: modules, ssr:false, runtimeConfig
├─ app/                      # composition only: app.vue, top-level pages wiring
├─ layers/
│  ├─ 0.core/                # domain kernel – no UI
│  │  ├─ shared/             # pure TS: entities, value objects, zod schemas, ids
│  │  ├─ server/             # db (drizzle), repositories, auth guard utils, event bus (SSE)
│  │  └─ app/                # api client ($fetch wrapper), Pinia Colada setup, realtime client
│  ├─ 1.ui/                  # design system + shell – no business logic
│  │  ├─ app.config.ts       # theme, component density defaults
│  │  ├─ assets/css/         # tokens (LCH vars), Inter
│  │  └─ app/                # layouts/default.vue (rail+sidebar+panel), Kn* primitives,
│  │                         # command registry, shortcut registry, peek, pickers
│  ├─ 2.auth/                # nuxt-auth-utils, login pages, middleware
│  ├─ 2.workspace/           # workspaces, teams, members, workflow states
│  ├─ 2.issues/              # issues, labels, sub-issues, comments, activity
│  │  ├─ server/api/issues/  # thin handlers → use-cases
│  │  ├─ server/usecases/    # application layer
│  │  └─ app/                # pages /[ws]/issue/[id], views (list/board), commands, queries
│  ├─ 2.projects/
│  └─ 2.views/               # saved views: filters, grouping, ordering, display props
└─ modules/                  # local modules, e.g. command-registry codegen, layer boundaries
```

The clean-architecture rules inside each domain layer:

- **Domain** (`shared/`): entities and rules as plain TypeScript, shared by client and server (for example, workflow state transitions and priority ordering).
- **Application** (`server/usecases`): use-cases such as `createIssue` and `moveIssue`. They depend on repository *interfaces* defined in `0.core`.
- **Infrastructure** (`0.core/server/db`): Drizzle repositories, plus SSE/WebSocket publish.
- **Presentation** (`app/`): pages, components, Colada queries and mutations, and command and shortcut contributions.
- **Cross-feature UI works by contribution, not by import.** Each domain layer registers commands (`registerCommands([...])`) and palette groups through a plugin. The `1.ui` palette and shortcut handler render whatever has been registered. This is how Linear's "one action, four entry points" stays decoupled.
- **Enforce the dependency direction:** `core ← ui ← domains ← app`. Nuxt doesn't stop cross-layer imports, so add an ESLint boundary rule (`eslint-plugin-nuxt-layers` / `layer-boundaries`).

Data flow for the "instant" feel: **Pinia Colada** handles the query cache and optimistic `useMutation` (`onMutate` → `setQueryData`, rollback `onError`), and **SSE** from Nitro pushes entity-change events that patch or invalidate the cache. The persistence layer is Drizzle (SQLite/libsql to start, Postgres later). Auth is `nuxt-auth-utils`.

### Known pitfalls (from docs/issues)
- Inside a layer, `~/` resolves to the *project*. Use `#layers/<name>/…` or relative paths. Paths in a layer's `nuxt.config` need `fileURLToPath(import.meta.url)`.
- `#shared` only maps to the root `shared/`. Layer-shared code must be imported through `#layers/core/shared/...`.
- Layer order: auto-scanned `layers/` load alphabetically, and **later letters win**. The numeric prefixes keep the order intentional.
- Auto-import collisions are resolved silently. Prefix components per layer (`Kn`, `Issue*`, `Project*`).
- NuxtHub's multi-layer DB schema merging has open bugs (#866, #845). Keep the schema in `0.core`, or use plain Drizzle.

### As built (slices 1+2)
The layer folders have no numeric prefixes (`core`, `ui`, `auth`, `workspace`). Nothing overrides anything across layers, so their order doesn't matter, and the names give clean `#layers/<name>` aliases. Each table schema lives in its own layer, and all migrations are generated into `core`. The app shell is the `/[workspace]` parent page inside the `workspace` layer, not a layout in `ui`: the shell needs workspace data, and `ui` stays domain-free.

### As built (slice 3)
- `layers/issues` owns the `issues` table, the team list page (moved from `workspace`) and `/[workspace]/issue/[identifier]`.
- Issue numbers come from a single `INSERT … (SELECT max(number)+1 …)` statement per team. A unique `(team_id, number)` index backs it up.
- Use-cases reuse the workspace repository port to resolve the team. Non-members get `not_found`. Statuses and assignees must belong to the issue's team.
- Property updates are optimistic: the change is applied to every cached copy (team lists and detail) before the request, and only the patched fields roll back on error.
- Shared issue UI state goes through `provideIssueContext` (team, members, `update`). `useIssueActions` contributes C/S/P/A/I to the registry, so the palette and keyboard stay in sync.
- Board, display options and saved views came in slice 5.

### As built (slice 4)
- The issue page has an inline title, a self-saving markdown description (`UEditor`, saved one second after typing stops and on blur), sub-issues with a done/total count, and an activity timeline with comments.
- Sub-issues are a same-team `parent_id`; the use-case rejects cycles. The page derives children and parent from the cached team list, so list edits and page edits stay in step.
- Activity rows are written in the same `db.batch` as the update. Title, status, priority, assignee and parent are tracked; description edits are not. Creation comes from the issue row, not an activity row.
- Comments are markdown, posted optimistically, and editable or deletable only by their author (403 otherwise). TipTap renders through its schema: raw HTML is dropped and `javascript:` links lose their href (checked in the browser).
- Not yet: @-mentions, image uploads, reactions, and setting the parent of an existing issue from the UI (the API supports it). Realtime updates came in slice 6.

### As built (slice 5)
- `IssueTeamView` owns the state (query, view options, focus, selection, shortcuts) and renders `IssueList` or `IssueBoard`. Both take the same groups from `buildGroups` in `app/utils/view.ts`, a pure module (filter → sort → group) covered by unit tests.
- A view is layout, grouping (status, priority, assignee, none), ordering (priority, created, updated, title), show completed, show empty groups, visible properties and filters. It is stored per workspace and team in `localStorage`, and each field is re-validated with zod on read, so a bad value falls back on its own.
- Drag-and-drop uses native HTML5 events, so no dependency was added. A drop turns the column into a property patch (`dropPatch`) and reuses the optimistic `update`, so a board move is just a property change, with the same rollback and activity row. Dragging a selected card moves the whole selection. Order within a column follows the view's ordering; there is no manual ranking yet.
- Group `+` prefills the new issue with the group's status, priority or assignee. Groups for values with no current option (a member who left) show as "Unknown" and accept no drops or creates.
- Keyboard and overlays: `defineShortcuts` calls `preventDefault()` on every key it handles, and Reka popovers and menus ignore an Escape that was already handled. So the view binds no keys while its own menus are open, and binds `Esc` only when there is a peek or selection to clear. Separately, the command registry skips every shortcut while focus is inside a menu, listbox or dialog, so menu typeahead letters never trigger `S`/`P`/`I`.
- Saved views are per browser for now. Server-side, shareable views (Linear's "Views") would turn `ViewOptions` into a table owned by `issues`; the schema is already the validation boundary.

### As built (slice 6)
- **Invalidation, not replication.** After every successful write, the issue use-cases publish `{ scope, teamKey, identifier }` through an `IssueEventPublisher` port to the topic `team:<id>`. Events carry no issue data: browsers refetch through the normal endpoints, which re-check access. `scope: 'timeline'` (comments) refreshes only the timeline.
- **Core owns the transport.** `core/server` has an in-process `EventBus` and `streamTopics()` (h3 `createEventStream`, a 25 s ping, cleanup on close). `GET /api/workspaces/:slug/events` in `issues` resolves the user's team topics (`listEventTopics`: non-members get 404, anonymous users 401) and streams them. One process only; a broker can replace the bus behind the same interface.
- **No echoes, no leaked ids.** Every `/api/` request carries the tab's id (`x-knbun-client`, added by a core `$fetch` plugin), and the stream is opened with `?client=<id>`. The server drops a tab's own changes from its stream and strips the origin from everyone else's, so tab ids never reach other users.
- **Client.** A client plugin in `issues` follows the route's workspace (the shell stays unaware of issues) with `useEventStream` from core. On an event it invalidates the team list, the issue and its timeline. After a reconnect it invalidates the whole workspace, since events may have been missed. Refreshes go through a write gate: while this tab has writes in flight they are queued, and any refetch already running when a write starts is cancelled and redone afterwards, so an old response can't wipe an optimistic change.
- **Workspace-wide data (added with AR-18).** Every member's stream also follows `workspace:<id>`. Creating, editing or deleting a label or project publishes `{ scope: 'workspace', issues }` there through a `WorkspaceEvents` port (`useWorkspaceEvents` in core). `issues` is true for deletes, which take the label or project off its issues. The client refetches the shell and the queries that layers registered with `registerWorkspaceData` (the labels list, the projects), plus the issue lists and timelines when `issues` is true.
- **Undo.** Status, priority and assignee changes, single or bulk, show a toast such as "3 issues moved to Todo" with Undo, also `⌘/Ctrl Z` while the toast is showing. Undo puts back the values from before the change and only for the issues whose write succeeded. Title and description edits don't toast; editors have their own undo.
- Known limits: a stream keeps the topics it opened with, so a member removed from a team keeps getting that team's change notices (identifiers only) until they reconnect. Changes made between the first page load and the stream opening aren't replayed. Undo overwrites any change someone else made to the same field in between. Over HTTP/1.1 each tab's stream uses one of about 6 connections per host.

### As built (slices 7–8: agents over MCP)
knbun's purpose is to let AI agents organize their own work, so agents are first-class members rather than an integration bolted on.
- **Identity in `auth`.** `users.kind` is `human` or `agent`, and password login treats agent accounts as unknown emails. `api_tokens` stores a SHA-256 of each `knbun_…` secret (32 random bytes, shown once), a display prefix, `lastUsedAt` (written at most once a minute) and `revokedAt`. `requireTokenUserId(event)` is the only way a token authenticates, and only `/mcp` calls it.
- **Membership in `agents`.** Creating an agent (owners and admins only) writes the account, the workspace membership and every team membership in one batch, then issues a first token. Removing one deletes its memberships and revokes its tokens, but keeps the account so past activity still has a name. Agents are ordinary `member`s, so they can't manage agents themselves. The settings page lives in `agents` and reaches the palette through `registerCommands`, so the shell doesn't know agents exist.
- **MCP as an adapter.** `server/routes/mcp.ts` uses the official SDK's web-standard Streamable HTTP transport in stateless JSON mode: each request authenticates and gets a fresh `McpServer` bound to that user, so there's no session state to share. The tools call the issues and workspace use-cases directly. Permission checks, activity rows and realtime events are the same code paths a browser uses: an agent's change appears live on every open board.
- **Names, not ids.** `mcp/vocabulary.ts` (pure, unit-tested) translates team keys, status names or kinds, priority labels and member names (or "me") to ids and back. Errors list the valid options, so a model can correct itself in one turn. `next_task` resumes started work before unstarted, then goes by priority.
- Known limits: no per-token scopes (a token is its agent), no rate limiting, `list_issues` filters in memory over the unbounded team list, and agents can't delete or edit comments over MCP.

### As built (slice 9a: invite links)
- **A `members` layer** owns how people get into a workspace: `workspace_invites` (migration 0004), its repository and use-cases, the API, `/<workspace>/settings/members` and `/invite/<link>`. It depends on `auth` (users, secrets) and `workspace` (memberships, teams); the shell reaches it only through the palette ("Invite people").
- **Single-use links, no email sending.** Owners and admins invite one email (normalised like signup) as admin or member. The link is `knbun_inv_` plus 32 random bytes, shown once; only its SHA-256 is stored (the helpers in `auth/server/usecases/secrets.ts` also back API tokens). A new invite to the same email revokes the pending one; inviting a current member is refused.
- **Atomic accept.** One `db.batch` runs a guarded UPDATE that claims the invite (open, unexpired) and two `INSERT … SELECT … ON CONFLICT DO NOTHING` that only match if that UPDATE claimed it for this user at this instant. So a link works once, a lost race adds nobody, and an existing member keeps their role. Only the signed-in human account with the invited email can accept.
- **The link is the secret:** the preview is `no-store`, and `/invite/**` is served with `Referrer-Policy: no-referrer`. Login and signup links keep `?redirect`, so a new person can sign up and land back on the invite.
- Known limits: signup doesn't verify email ownership, so a leaked link can be used by whoever registers the invited address first (AR-14). Joining adds you to every team until teams can be chosen (AR-12). The members list, roles and removal come next (AR-11).

### As built (slice 9b: members, roles and removal)
- **Settings → Members** lists everyone (people with their email, agents) to any member. Owners manage everyone; admins manage admins and members but never owners and can't make owners; members can only leave. Agents keep the member role and are removed on the agents page. The rules are pure functions in `members/shared/members.ts`, used by both the API and the UI.
- **A workspace always has an owner.** The "another owner exists" check sits inside the same UPDATE/DELETE statement, so two owners stepping down at once can't both succeed.
- **Removal is one batch:** the guarded membership DELETE, then (only if they're really out) their team memberships, an `assignee` activity row per assigned issue (by whoever removed them), and the unassignment.
- **Access ends live.** `core` has `membershipTopic(workspace, user)`; every SSE stream also listens on its owner's topic and closes when it fires. Removing someone (or leaving) publishes it, so a removed person stops getting events at once, and reconnecting gets 404.
- Known limits: other open boards learn about the unassignments only when they next refetch, because removal publishes no team events. Removing an agent still leaves its issues assigned.

### As built (slice 9c: teams)
- **Open teams, like Linear.** A new `teams` layer sits above `issues`, and its tables stay in `workspace`. Every member sees every team on **Settings → Teams** and can join or leave one. Owners and admins create and rename teams and add or remove anyone. The rules are in `teams/shared/teams.ts` and are shared by the API, the pages and the palette.
- **Keys** are 1–5 letters, because issue identifiers only parse letters. They are unique per workspace and fixed once created. A new team gets the default statuses and its creator as first member, in one batch.
- **Leaving a team** unassigns your issues in that team only, because an assignee must be in the issue's team. The unassignment statements check that you are in the team and run before the DELETE, all in one transaction. Someone already off the team who is still assigned (a deleted agent) is left alone.
- **Live access follows team membership.** Joining, leaving or creating a team publishes `membershipTopic`. That user's streams close, the browser reconnects with its new topics, and the resync also refreshes the shell, so the sidebar follows.
- **Palette actions follow the role:** `useCachedRole()` reads the cached shell, so plugins hide "Create team" and "Invite people" from members.
- **Known limits:** a rename reaches other people's sidebars only on their next shell refetch. ~~There is no team deletion or archiving yet.~~ Archiving came in AR-24, below. Deletion was declined.
- **Archiving a team (AR-24).** Archiving was chosen over deleting because nothing is lost: the key, numbers and links stay. Owners and admins archive a team from its settings, with a confirm, and unarchive it from the notice there. `teams.archived_at` was added in migration 0011.
  - **Read-only:** the issue use cases call `assertWritable`, so every create, edit, comment, trash and restore gets 409 "KEY is archived. Unarchive it first." Reading still works. The team can't be renamed, and nobody joins or leaves it; this is checked in the use case and in the SQL. Invites and new agents skip archived teams.
  - **The workspace keeps one team that isn't archived.** The check is inside the UPDATE, so two archives at once can't remove both.
  - **Trash:** an archived team's trash isn't purged until the team is unarchived. Restoring it is refused, so purging would lose data. After unarchiving, anything older than 30 days goes at the next hourly purge.
  - **Client:** the sidebar, home and palette hide archived teams. The shell carries `archived`. On an archived team's pages, `IssueContext.readOnly` turns off issue commands and the issue page is inert, with a notice linking to settings. Archiving publishes a workspace change, so other people's sidebars follow.
  - **MCP:** `get_workspace` marks archived teams, `next_task` skips them, and team-less calls default to the only team that isn't archived.
  - **Known limits:**
    - The archived check on issue writes is in the use case only, so a write that races the archive can land once.
    - Removing a member, deleting an agent, and deleting a label or project still detach those from an archived team's issues, because the data must stay consistent.

### As built (slice 9d: trash)
- **Deleting goes to a trash, like Linear.** `issues.deleted_at` and `deleted_by` mark it. Trashed issues leave every list (team lists, MCP `list_issues` and `next_task`) but still open by identifier, read-only behind a banner with Restore. Changes and comments get 409, and the repository's update re-checks the trash inside its transaction, so a racing delete wins. **Recently deleted** (`/:workspace/trash`, or the palette) lists your teams' trash. An hourly in-process job purges anything older than `TRASH_DAYS` (30), and comments and activity cascade.
- **Numbers are never reused.** `teams.issue_counter` is bumped in the same transaction as the insert, never below the highest number in use, so it can't get stuck. Migration 0005 backfills it from each team's highest number.
- **Sub-issues of a trashed parent** read as top-level (a SQL `CASE` over the stored link), and restoring the parent brings the link back. Parent checks still walk trashed issues, so a restore can't close a loop.
- **UI:** Delete issue (⌘/Ctrl ⌫, or the palette) acts on the selection, the focused row or the open issue, and its toast's Undo restores it. MCP has `delete_issue` and `restore_issue`.
- **Known limits:**
  - A comment racing a delete can still land on the trashed issue.
  - Clearing the parent of a sub-issue whose parent is trashed drops the stored link without an activity row.
  - Purging happens per server process.

### As built (slice 9e: email verification)
- **Mail is a port in `core`** (`server/mail/mailer.ts`). `useMailer()` picks Resend's HTTP API when `NUXT_MAIL_RESEND_API_KEY` is set. Without a key it logs emails in dev and refuses to send in production. Links use `NUXT_APP_URL` (dev falls back to the request origin), never the Host header.
- **Verification links** are single-use secrets (`knbun_ver_…`), stored as SHA-256 hashes in `email_verifications`, valid 24 h, with at most one email a minute and five a day per account. The limits are checked in the insert itself, so simultaneous requests can't get past them. A link only verifies the account while it still has the address it was sent to. Using it and setting `users.email_verified_at` happen in one transaction.
- **Signup sends the link.** If sending fails the signup still succeeds, and the person can resend. `/verify-email/:token` works signed in or not and never signs anyone in. It only refreshes the matching session's `emailVerified`.
- **The gate is on invites.** Accepting one needs a verified address, which closes the leaked-link hole from AR-10. Unverified people can still use their own workspaces, with a notice in the sidebar footer.
- **Migration 0006** grandfathers existing people as verified, except anyone a pending invite is waiting for.
- **Known limits:**
  - There is no per-IP limit, so signups can still reach many addresses once each.
  - Concurrent uses of the same link can hit SQLITE_BUSY (a 500) for the losers.
  - ~~There is no way to change your email yet.~~ Done in AR-23, below.
- **Changing your email (AR-23).** Account menu → Change email, with the current password. It mails a link with `purpose = 'change'` (migration 0010) to the new address, under the same limits. The account keeps its address until the link is used. Using it moves the account to the new address, verified, in one transaction, and the old address gets a notice. Only the latest request works, and using one retires every other unused link of the account, so no older link can move it back. Refused requests (wrong password, address taken) count 5 per 15 minutes per account, so the endpoint can't be used to guess passwords or look up addresses. Other signed-in devices show the old address until they sign in again; nothing authorizes on the session's email.

### As built (slice 10a: labels)
- **Labels belong to the workspace.** Any team's issues can use them, and an issue can have up to 20. The `labels` table is in `workspace`, next to teams, and the workspace shell lists the labels. `issue_labels` is in `issues`.
  - Names (labels and projects) are unique per workspace in any case and any language. SQLite's `lower()` only folds ASCII, so a `name_key` column holds `nameKey(name)` (NFKC, Unicode lowercase) under the unique index. Migration 0009 adds it, and `backfillNameKeys` fills it after migrating. Names that already collide keep no key and are logged as a warning, so the app still starts; renaming one lets the next start finish. The old `lower(name)` indexes stay as a backstop for keyless rows and older releases.
  - Colors must be `#rrggbb`, since they end up in inline styles.
  - A workspace can have up to 250 labels.
- **The `labels` layer** owns Settings → Labels and its API. Anyone creates, renames and recolors labels; only owners and admins delete them, which takes the label off every issue (cascade).
- **An issue's labels are one set.** Create and update take the whole `labelIds`:
  - Ids that aren't the workspace's labels are dropped rather than refused, so a label deleted under a stale client doesn't fail the rest of the change.
  - The repository only attaches labels from the issue's own workspace.
  - Each label added or removed is an activity row (`field: 'label'`).
- **UI:**
  - `L` opens a multi-select picker for the focused issue or the selection. A label only some of the targets have shows a dash, and every toggle can be undone.
  - Pills appear on rows, cards, the issue page and the create modal.
  - You can filter by label (any of the chosen labels, or none) and group by label. An issue shows under each of its labels. Dragging between label columns swaps the label, and dropping on "No labels" clears them all.
  - Views saved before labels existed (version 1) are upgraded to show them.
  - Pickers that stay open close on Esc themselves, otherwise the undo toast would take the Esc.
- **MCP:**
  - `get_workspace` lists the labels.
  - `create_issue` and `update_issue` take `labels`, `add_labels` and `remove_labels` by name.
  - `list_issues` and `next_task` take a `label`.
- **Known limits:**
  - ~~Label changes reach other people's apps only on their next refetch.~~ They are live since AR-18 (see slice 6).
  - Labels can't be created inline from the picker yet.
  - A label deleted between the check and the write can leave an "added a deleted label" activity row.

### As built (slice 10b: projects)
- **Projects belong to the workspace**, like labels, so issues of any team can be in one. An issue is in at most one project (`issues.project_id`).
  - A project has a name (unique per workspace in any case), a Markdown summary, a status, an optional lead and an optional target date.
  - The statuses are Backlog, Planned, In Progress, Paused, Completed and Canceled.
  - The lead must be a member of the workspace. The target date must be a real `YYYY-MM-DD` day.
  - A workspace can have up to 500 projects.
  - The `projects` table is in `workspace`, and the workspace shell lists the projects.
- **The `projects` layer** owns the Projects page (in the sidebar, or G then P), the project page and their API.
  - Anyone creates and edits projects. Only owners and admins delete one; its issues stay, out of any project (`ON DELETE SET NULL`, hand-edited into migration 0008 because drizzle-kit leaves it out of `ADD COLUMN`).
  - The project page lists the project's issues grouped by team. Each team gets its own issue context, so the rows can be edited in place, with undo.
- **Progress** is the completed issues out of all but the canceled ones. It only counts issues of the viewer's teams, because issues of other teams aren't visible to them. The project page works it out from the issues on screen, so it follows changes at once.
- **An issue's project** is a property like the assignee:
  - `Shift P` sets it for the focused issue or the selection, with undo.
  - It shows as a chip on rows, cards, the issue page, peek and the create modal. A sub-issue starts in its parent's project.
  - You can filter and group by project. Board drags move issues between projects.
  - Views saved before projects existed (version 2) are upgraded to show the project.
  - The project must be the workspace's: the use case refuses others (400), and the repository stores only a project of the issue's workspace. If the project is gone by the time of the write, the issue gets none, and the activity says so.
- **Sidebar links:** layers can now add workspace-wide sidebar links through `registerSidebarLink` (workspace layer), the way they add commands.
- **MCP:**
  - `get_workspace` lists the projects with their status, lead and target date.
  - `create_issue` and `update_issue` take a `project` by name, or null for none.
  - `list_issues` and `next_task` take a `project`.
- **Known limits:**
  - ~~Project changes reach other people's apps only on their next refetch.~~ They are live since AR-18 (see slice 6).
  - The 500-project cap is checked before the insert, not atomically.
  - ~~There are no project milestones, members or updates yet.~~ Updates came in AR-26, below. Milestones (AR-27) and members (AR-28) are next.
- **Project updates (AR-26)** are short Markdown posts with a health: On track, At risk or Off track. The latest update is the project's health. `ProjectSummary` carries `health` and `lastUpdateAt`, read by a subquery, so deleting the latest update falls back to the one before.
  - **Who:** any workspace member, agents included, can post. Only the author can edit or delete an update; this is checked in the use case and in the SQL. Outsiders get 404.
  - **Storage:** the `project_updates` table was added in migration 0012. Updates are deleted with their project, and a removed author's updates stay, with no author. There are up to 1000 per project, checked in the INSERT.
  - **UI:**
    - The project page has an Updates section. The composer has a health toggle (preset to the current health) and the editor. The posts show newest first, with edit and delete for their author.
    - The palette has "Write project update", and the projects list has a Health column.
    - Changes publish a workspace event, and the updates' query key is under `projectKeys.root`, so other people's pages refresh live.
  - **MCP:** `get_project` returns the status, lead, target date, progress, health and the latest 10 updates. `post_project_update` takes the health loosely ("at risk", "at_risk"). This makes the agents layer also depend on projects; there is no cycle.
  - **Known limit:** the health is only checked in the application. The table has no CHECK constraint.
- **Project milestones (AR-27)** split a project into stages. Each has a name, which is unique within the project in any case, and an optional target date. They are ordered by date, with undated ones last.
  - **Who:** any member can add, rename, re-date or delete them. Outsiders get 404, and so does a milestone reached through another project's path.
  - **Storage:** migration 0013 adds `project_milestones`, which are deleted with their project, and `issues.milestone_id`. Its `ON DELETE SET NULL` was hand-edited in, like 0008. A project has up to 50 milestones, checked in the INSERT.
  - **Delivery:** milestones reach the apps through the workspace shell (`WorkspaceShell.milestones`), so the issues layer can use them without depending on projects.
  - **An issue's milestone** must belong to the project the issue ends up in.
    - The use case refuses any other with 400.
    - The repository's UPDATE also only stores a milestone of the resulting project. It checks the patched project, or the row's current one when the project doesn't change.
    - Moving an issue to another project clears its milestone unless one of that project is named. The client does the same at once (`withMilestoneCleared`), so undo puts both back.
    - Changes are recorded as `milestone` activity.
  - **UI:**
    - The project page has a Milestones section. You can add a milestone (name and date), rename it with a double-click or the menu, change its date, or delete it. Each milestone shows its progress.
    - The project's issues are listed by milestone, then "No milestone", each by team.
    - The palette has "Add milestone", and the issue page has a Milestone property for issues in a project.
  - **MCP:** `update_issue` takes a `milestone` by name, resolved in the issue's resulting project. Issue summaries name the milestone, and `get_project` lists milestones with their progress.
  - **Known limits:**
    - Name uniqueness uses SQLite's ASCII `lower()`, not the Unicode name key that labels and projects use.
    - Undoing a project move fails if the old milestone was deleted meanwhile; the error toast says so.
    - Deleting a milestone records no activity on its issues, the same as deleting a project.
    - There is no milestone filter or grouping in team views yet.
- **Project members (AR-28)** are the people on a project besides its lead.
  - **Who:** any member can add a workspace member to a project or take one off, with `PUT`/`DELETE /projects/:id/members/:userId`. Both return 204 and are idempotent.
    - Someone outside the workspace is refused with 400. The check is inside the INSERT, so a person removed meanwhile can't be added.
    - Outsiders calling the routes get 404.
  - **Storage:** migration 0014 adds `project_members`. Rows are deleted with the project or the user.
    - Removing someone from the workspace, a person or an agent, takes them off its projects in the same transaction. For people this only happens once they are really out, so a refused last-owner removal keeps them.
  - **Delivery:** projects carry `memberIds`, in the order they were added.
  - **UI:**
    - The project page has a Members chip with their avatars, next to the lead. Its picker adds or removes people and stays open between picks. The palette has "Add or remove project members".
    - The projects list has a Members column and an All projects / My projects switch, kept in the URL as `?filter=mine`. "My projects" means those you lead or are a member of (`isOnProject`).
  - **MCP:** `get_project` names the members.
  - **Known limit:** being on a project grants no extra access. It is a label of who works on it, like Linear's.

## 6. Proposed delivery slices

1. **Shell & design system**: tokens, theme, rail, sidebar, panel layout, command and shortcut registries, palette (no data).
2. **Core + auth**: Drizzle, SQLite, nuxt-auth-utils, workspace and team bootstrap.
3. **Issues list**: grouped list, keyboard navigation (J/K/X/Space/Enter), property pickers, optimistic mutations.
4. **Issue detail**: editor, sub-issues, activity and comments.
5. **Board view and saved views**: Ctrl B toggle, drag-and-drop between status columns, display options.
6. **Realtime**: SSE invalidation, toasts with undo.
7. **Agent access**: agent members, API tokens, settings page.
8. **MCP server**: `/mcp` tools over the issue use-cases.
