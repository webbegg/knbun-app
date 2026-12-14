# knbun as an agent workbench: phase 1 research

Status: research and recommendations, **for discussion**. These are not decisions yet. Retrieved 2026-12-12.
Inputs:
- the Orbit Workbench demo by Tuomas Artman (transcript supplied by the user)
- three primary-source research passes: Linear; agent-session tools; shaping, triage and context engineering

Claims are cited inline. **[unverified]** marks a claim with no written primary source.

---

## 0. TL;DR

The demo shows a single loop: **project context → session → artifacts back on the project**.
- Linear's "build it" prompt works because the project's spec, updates and mockups already sit in one place and get injected automatically.
- knbun already has projects, milestones, updates and an MCP server with agent members.

Phase 1 needs four pieces:

1. **Documents** attached to projects (and the workspace), readable and writable over MCP.
2. **One context assembler.** It builds a small briefing for any issue or project. Every surface uses the same briefing: MCP, copy-prompt, deep link, and later a runner.
3. **Agent sessions** as first-class records. Each has a state machine, typed activities, artifacts (PR, issue, notes), and a "needs input" inbox.
4. **An Ideas intake with a readiness gate.** Ideas are shaped into a pitch and routed to a project or proposed as a new one. A rubric scores readiness, and items below the threshold go to a research agent, with a budget and human approval.

Launching sessions starts cheap: deep links, copy-prompt, and a session-scoped MCP token. A local runner comes in phase 2, cloud sandboxes in phase 3.

---

## 1. What the reference product does (Linear Orbit, Dec 2026)

Orbit (2026-12-09) announced five parts: Signals, Workbench, Reviews, Automations/Autopilot, and a "shared foundation for context: teams, documents, initiatives, projects, issues" (https://linear.app/releases/2026).

| Demo feature | Written source | Status |
|---|---|---|
| "+" → Chat or Code. Code runs in Linear's cloud or on **your own devices with your existing Claude Code or Codex subscription** | https://linear.app/docs/workbench, https://linear.app/workbench | Workbench: opt-in **beta** |
| Session scoped to a project; "build it" works | "Agents start with the issues and projects behind the work. No copy-paste prompts"; "Sessions sit under the project they belong to" (https://linear.app/workbench). Coding sessions start with "the original request, customer signal, product decisions, related work, and discussion" (https://linear.app/now/coding-sessions-for-linear-agent) | The exact injected payload is **[unverified]** |
| Sessions grouped by project, "Needs input", snooze until attention | Workbench docs | beta |
| Signals: feedback grouped into themes with revenue | Product page plus a waitlist (https://linear.app/signals). Built on Customer Requests (https://linear.app/docs/customer-requests) | **waitlist**; theme mechanics **[unverified]** |
| Triage auto-applies team, project, assignee and labels | Triage Intelligence auto-apply (https://linear.app/docs/triage-intelligence) | GA (Business+) |
| Auto-fix trivial bugs through to merge | Today: the "Investigate and delegate bug reports" automation opens a PR and tags a human reviewer (https://linear.app/docs/automations) | Autopilot "**coming soon**"; auto-merge **[unverified]** |
| PR autopilot: fix checks and conflicts, address comments | On request today (https://linear.app/docs/linear-cloud-coding-agent) | coming soon |
| Screenshots, preview tab, terminal on a cloud dev server | Coding environments: dev-server config, preview, terminal, billed sandboxes; reads `AGENTS.md` and skills (https://linear.app/docs/linear-cloud-coding-agent, https://linear.app/docs/ai-credits) | GA |
| Steer from mobile across cloud and local sessions | Workbench docs FAQ | beta |

**Documents** (GA 2026-12-03, https://linear.app/docs/documents, https://linear.app/changelog/2026-12-03-linear-documents):
- They live on projects, initiatives, team homes, the workspace, or private.
- Nesting goes up to 5 levels, with templates.
- Version history includes agent edits, which are highlighted.
- `@doc` mentions work inside agent guidance, so an agent follows the doc's instructions.
- "Document content changed" is an automation trigger.
- Documents are exposed over MCP.

**Agent platform** (https://linear.app/developers/agent-interaction, https://linear.app/developers/agents):
- An `AgentSession` has states `pending | active | awaitingInput | error | complete | stale`, derived from the last activity.
- Activities are `thought | action | elicitation | response | error`.
- `promptContext` is XML containing the issue, its parent, the project name and summary, comment threads, and guidance with its origin.
- `externalUrls` carries the PR or live-session links.
- **Delegate ≠ assignee**: the human stays accountable.
- Workspace and team **agent guidance** apply, and the team's guidance wins.

**Gaps knbun has to design itself:**
- Linear has **no "ideas" object.** Shaping happens in docs, Proposed initiatives and chat.
- It has **no "lacks context" detector.** Triage routes issues; it doesn't score sufficiency.
- Its launchers for external agents pass only the project *name*, not its docs (https://linear.app/docs/open-issues-with-custom-scripts).

---

## 2. How sessions get context elsewhere

| Tool | Session model | Context in | Results out |
|---|---|---|---|
| **t3code** (https://github.com/pingdotgg/t3code) | Local server; one worktree per thread; event-sourced orchestrator; provider adapters (Claude Agent SDK, Codex app-server, ACP) | `--append-system-prompt-file`; prompt links (8k-character cap, never auto-send); **injects its own authenticated MCP server into each thread** | Its own `/mcp` (`t3_thread_launch/wait/read`) plus webhooks |
| **Conductor** (https://docs.conductor.build) | Mac app; one worktree per task; setup, run and archive scripts | Workspace from a Linear or GitHub issue inherits its title, description and context. Deep links: `conductor://prompt=…&linear_id=…` | HTTP API and MCP (cloud) |
| **Vibe Kanban** (https://github.com/BloopAI/vibe-kanban; company shut down 2026-04, now community-run) | Issue → workspace (branch, terminal, dev server). Claude via `stream-json`, Codex via app-server, plus ACP | **Its MCP server identifies the issue from the agent's cwd** (`get_context`) | MCP tools update issues and sessions |
| **Claude Code** (https://code.claude.com/docs/en/hooks, …/agent-sdk/overview) | CLI and Agent SDK; resume and fork are local to one machine | CLAUDE.md/AGENTS.md; a **SessionStart hook can inject `additionalContext`** | Hooks, MCP. **Third-party products may not use claude.ai subscription login without Anthropic approval; use API keys** |
| **Codex** (https://developers.openai.com/codex/app-server) | app-server JSON-RPC; SDK `startThread/resumeThread` | AGENTS.md concatenation (32 KiB default cap) | Its Linear integration posts progress to Activity plus a PR link |
| **ACP** (https://agentclientprotocol.com/protocol/session-setup) | A standard way for clients to drive agents | `session/new` takes `cwd`, `mcpServers` and optional `systemPrompt` | `session/update` stream |

**Common pattern:**
- **Push** a small, high-signal briefing to the agent.
- **Let it pull** everything else over MCP.
- **Have it write back** over MCP: status, activities, PR link, summary.

This matches Anthropic's context-engineering guidance: "smallest possible set of high-signal tokens" and just-in-time retrieval (https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents).

**Launch architectures, in order of cost:**
1. **Deep link / copy-prompt plus MCP.** Trivial to build. Progress is visible only if the agent calls back.
2. **Local runner daemon.** Worktrees, setup scripts, streamed events. You own process supervision, ports and CLI upgrades. This is what Orbit's "Devices" option is.
3. **Server-side headless SDK.** Full control, but requires sandboxes, secret handling and API-key billing.
4. **ACP client.** One adapter covers many agents. The spec is still moving (remote support in progress).

---

## 3. Shaping ideas and readiness

- **Shape Up** (https://basecamp.com/shapeup/1.5-chapter-06):
  - A pitch has five parts: **Problem, Appetite, Solution, Rabbit holes, No-gos**.
  - There is **no backlog**: unbet pitches are let go, because "important ideas will come back" (https://basecamp.com/shapeup/2.1-chapter-07).
- **Spec Kit** (https://github.com/github/spec-kit):
  - `spec.md` holds user stories with Given/When/Then, `FR-###` requirements, `SC-###` success criteria, and assumptions.
  - Unknowns are marked inline as `[NEEDS CLARIFICATION: …]`.
  - `clarify` asks at most 5 questions and writes the answers back.
  - `analyze` is a read-only consistency check.
- **Kiro** (https://kiro.dev/docs/steering/): steering docs `product.md`, `tech.md` and `structure.md`, with inclusion modes always, fileMatch, manual and auto. Size warnings at 40k characters per file and 100k for the always-included set. EARS requirements ("WHEN … THE SYSTEM SHALL …").
- **Readiness scoring:**
  - **Atlassian Rovo Readiness Checker** scores Completeness, Clarity, Auditability and Estimated, with feedback per criterion (https://www.atlassian.com/software/rovo/use-cases/agent-readiness-checker).
  - Linear and Plane do routing and duplicate detection, not sufficiency.
- **Research agents** (https://www.anthropic.com/engineering/multi-agent-research-system):
  - An orchestrator delegates to sub-agents.
  - Multi-agent research costs about 15× the tokens of chat, so **scale effort to the gap**.
  - Prefer primary sources: early versions favoured SEO farms.
  - Each sub-agent brief states the objective, output format and boundaries.
  - An LLM judge grades citation accuracy.
- **Long-running agents** (https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents):
  - Keep machine state in JSON or database fields, not Markdown, because agents overwrite Markdown status.
  - Work one feature at a time.
  - Use a progress log.

---

## 4. Recommendations for knbun

### R1. Documents layer (`layers/docs`)
- **Ownership:** a document belongs to a workspace, optionally to a project (and a team later). It has a title, Markdown body, parent (nesting), `kind` and `createdBy` (person or agent).
- **Revisions:** every save records who made it, so agent edits are visible.
- **Kinds:** `spec`, `decision` (ADR), `research`, `guidance`, `note`. A small, typed set lets the context assembler choose what to include.
- **Project page:** a Documents section on the project overview. Workspace docs appear in the sidebar.
- **MCP:** `list_docs`, `get_doc`, `search_docs`, `create_doc`, `update_doc`. Agent edits go through the same use-cases, activity log and live updates as everything else (the existing pattern).
- **Guidance docs:** a `guidance` doc on the workspace or project acts as agent guidance. The most local guidance wins, as in Linear.

### R2. Context assembler (in core or agents)
- **One function:** `buildContext(target: issue | project | idea, budget)` produces a briefing in Markdown or XML, modelled on Linear's `promptContext`.
- **Contents:**
  - the target
  - its parent or project goal
  - the latest project update
  - acceptance criteria
  - guidance, tagged by origin
  - **doc titles plus IDs only** (the agent pulls full text through `get_doc`)
  - a footer naming the knbun MCP tools for writing back
- **Untrusted content:** issue and comment text is fenced as data, never placed at system-prompt level (a prompt-injection defence).
- **Consumers:** MCP `get_session_context`, the "Copy prompt" button, deep links, and a later runner.

### R3. Agent sessions (extend `layers/agents`)
- **Tables:**
  - `agent_sessions`: id, project, issue (optional), launchedBy, agent member, target (`chat | local | external`), state.
  - `agent_session_activities`: the typed activity stream.
  - `agent_session_artifacts`: PR URL, created issue, doc, screenshot.
- **States** copy Linear's set: `pending | active | awaitingInput | complete | error | stale`.
- **Session-scoped bearer token:** bound to the session's issue or project, short-lived and revocable, with read plus write-back rights. It identifies the session, the way Vibe Kanban identifies its context from the cwd.
- **New MCP tools:** `get_session_context`, `post_session_activity`, `attach_artifact`, `complete_session(summary)`.
- **"Prompt-only" sessions** (no issue) automatically create an issue on completion. This leaves a trail, as in the demo.
- **Workbench view:** sessions grouped by project, plus a "Needs input" list in the inbox. Real-time updates come free from the existing event bus and server-sent events.
- **Transcripts:** store the summary and artifacts, not raw transcripts. Resume is local to one machine anyway, per the Claude SDK docs.

### R4. Launch targets (phase 1 = no runner)
- **Copy for Claude Code / Codex:** a one-line command with the briefing plus an `mcp add` that uses the session token.
- **Deep links:** "Open in Conductor" (`conductor://prompt=…`) and "Open in t3code" (`app.t3.codes/new?prompt=…`), within URL length limits.
- **Repo-side snippet:** an `AGENTS.md` snippet plus an optional Claude Code **SessionStart hook**. The hook reads the issue key from the branch name, calls knbun, and prints the briefing. This also covers sessions a user starts by hand.

### R5. Ideas intake plus readiness gate
- **Ideas as their own object** (or an issue type in a workspace-level "Ideas" team). Columns:
  - **Raw:** free text, links, screenshots.
  - **Shaping:** an agent drafts the five-field pitch and finds duplicates and related items.
  - **Routed:** it suggests an existing project or a "new project" proposal, with reasons. A human accepts or declines.
  - **Bet / Archived:** a human decides. Unbet ideas auto-archive after N weeks, so no backlog builds up.
- **Readiness rubric** for ideas and issues. Each field scores 0–2 and carries a reason. The result is stored as **database fields or JSON, not prose**:
  1. problem or user value
  2. testable acceptance criteria
  3. bounded scope (appetite, no-gos)
  4. clarity (count of `[NEEDS CLARIFICATION]` markers)
  5. codebase anchors (files, modules, ADRs)
  6. dependencies and duplicates resolved
  7. risks named
  8. size
  9. how to verify

  Proposed gate: ≥ 13/18, with no zero on field 2 or 3.
- **Below the gate:** the item moves to **Needs research**. A research session (R3, target `chat`) runs with token, minute and tool-call caps. It searches the codebase first, then the web, using primary sources. It writes a **research doc** (R1) with citations and an explicit unknowns list. A human approves merging it into the description. Anything still unknown moves to **Needs info**, which expires.
- **Scoring:** an agent does the scoring, triggered on demand or by triage rules, never on every issue automatically (cost). A separate judge prompt prevents score inflation.

### R6. Triage suggestions (phase 1.5)
Suggest the team, project, labels, priority and duplicates, each with expandable reasoning. Autonomy rises in steps per property: **suggest → auto-apply**. Auto-fix and auto-merge stay out until phase 3, with merge human-gated by default.

---

## 5. Proposed phasing (to turn into the milestone doc)

| Phase | Scope | Why this order |
|---|---|---|
| **1a: Context foundation** | R1 Documents, R2 assembler, MCP doc tools | Everything else consumes context |
| **1b: Sessions v0** | R3 sessions, session tokens, Workbench view; R4 copy-prompt, deep links, hook | Delivers "open a session that knows the project" with no infrastructure |
| **1c: Ideas plus readiness** | R5 Ideas board, pitch, routing, rubric, research sessions | Needs docs (research output) and sessions (the research runs) |
| 2 | Local runner (`npx knbun runner`): worktrees, `knbun.json` setup scripts, ACP + Claude `stream-json` + Codex app-server, outbound WebSocket. R6 triage suggestions. Signals-lite (external feedback → ideas) | Orbit's "Devices" option; only once v0 shows people want it |
| 3 | Cloud sandboxes with preview and terminal; PR autopilot; auto-fix of trivial bugs | Heavy infrastructure and cost; Linear itself still marks these "coming soon" |

---

## 6. Open questions to discuss

1. **Ideas model:** a separate `ideas` table, or issues in a special "Ideas" team with triage-like states? (A separate table keeps pitches distinct from work. Issues reuse the list, board and comments for free.)
2. **Where do agents run in phase 1?** Is "external" (the user's own Claude Code, Codex, Conductor or t3code calling back over MCP) enough? Or is a built-in **chat** agent needed in-app from day one? A built-in agent means knbun holds an API key and runs an agent loop server-side.
3. **Research runner:** who executes research sessions in 1c? The user's local agent via MCP, or a server-side agent with an API key (cost and keys in knbun)?
4. **Doc scope:** project and workspace only, or team docs and nesting from the start?
5. **Readiness rubric:** adopt the 9 fields above, or a smaller set (e.g. Rovo's 4) at first?
6. **Repo binding:** does a project map to a git repo (needed for deep links, branch names and the later runner)? One repo per project, or per team?
7. **Session token scope:** read plus comment only by default, or allow status changes and issue creation?

## 7. Pitfalls (gathered from all three research passes)

- **Context bloat.** Push titles and IDs, pull bodies. Respect caps: Codex 32 KiB, Kiro 40k/100k, URL limits.
- **Prompt injection** through issue or customer text. Fence it as untrusted data.
- **Token leakage** through deep links and shell history. Keep tokens session-scoped, short-lived and revocable.
- **Cost.** Gate research by score and budget; multi-agent research costs about 15× chat.
- **Silent edits.** Research and agent edits go into revisions or notes, and a human approves the merge.
- **Backlog creep** in Ideas. Archive automatically.
- **Vendor churn.** Vibe Kanban shut down, Crystal was deprecated, Superset was renamed. Depend on MCP and ACP, not on any one tool.
- **Treating the demo as shipped.** Signals and Autopilot are not GA. Don't plan around behaviour Linear hasn't documented.

## M2 launch commands

Checked 2026-12-13 for M2's "Open session" (feature plan `m2-briefings`, S7, D9, D10). The question: can each tool start one run with knbun's MCP server and a bearer token, without writing to the user's config?

| Tool | Per-run MCP config | Verdict |
| --- | --- | --- |
| Claude Code | Yes: `--mcp-config` with inline JSON | Ship |
| Codex | Yes: `-c` dotted-key overrides, with the token read from an environment variable | Ship |
| Conductor | No: the deep link takes a prompt, a repo path and a branch only | Drop (D10) |
| t3code | No: `t3code://` links only open an existing thread | Drop (D10) |

- **Claude Code.**
  - `--mcp-config` "Load[s] MCP servers from JSON files or strings (space-separated)" ([CLI reference](https://code.claude.com/docs/en/cli-reference)). It adds to the user's own servers; `--strict-mcp-config` would replace them, so we don't pass it.
  - An HTTP entry is `{ "type": "http", "url": …, "headers": { "Authorization": "Bearer …" } }`. "A JSON entry that has a `url` but no `type` is a configuration error" ([MCP docs](https://code.claude.com/docs/en/mcp)).
  - The docs describe `${VAR}` expansion for `.mcp.json`, not for inline strings. The launch command therefore puts the token in the header directly.
  - Command shape: `claude --mcp-config '{"mcpServers":{"knbun_session":{"type":"http","url":"<origin>/mcp","headers":{"Authorization":"Bearer <token>"}}}}' --allowedTools 'mcp__knbun_session__get_session_context mcp__knbun_session__post_session_activity mcp__knbun_session__attach_artifact mcp__knbun_session__complete_session' -- '<prompt>'`.
  - The server is named `knbun_session` so it can't clash with a saved `knbun` server.
  - `--allowedTools` pre-approves the four session tools by name (owner's choice, 2026-12-14). Never the whole server: a session token reaches every knbun tool, including issue writes and deletes, and those must still ask.
  - Confirmed with `claude -p` and no other approval flags: the session completed, and a `create_issue` call was refused for lack of permission.
  - The `--` matters. `--mcp-config` takes several values, so without it Claude Code reads the prompt as a second config and stops ("was read as a value of --mcp-config, not as a prompt · put a prompt before --mcp-config or after --"). Found in M2's manual run, 2026-12-14; with `--`, real Claude Code connected, read its briefing and completed the session.
- **Codex.**
  - `-c`/`--config` overrides any key for a single run: "Keys can use dot notation to set nested values (for example, `mcp_servers.context7.enabled=false`)", and values are TOML ([Advanced config](https://developers.openai.com/codex/config-advanced)). CLI overrides take top precedence ([Config basics](https://developers.openai.com/codex/config-basic)).
  - Streamable HTTP servers take `mcp_servers.<id>.url` and `mcp_servers.<id>.bearer_token_env_var` ("Environment variable sourcing the bearer token for an MCP HTTP server") ([Config reference](https://developers.openai.com/codex/config-reference)). A literal `bearer_token` is no longer supported for streamable HTTP ([openai/codex#5011](https://github.com/openai/codex/issues/5011)).
  - Command shape: `KNBUN_SESSION_TOKEN='<token>' codex -c 'mcp_servers.knbun_session.url="<origin>/mcp"' -c 'mcp_servers.knbun_session.bearer_token_env_var="KNBUN_SESSION_TOKEN"' -c 'mcp_servers.knbun_session.tools.<tool>.approval_mode="approve"'` (once per session tool) `'<prompt>'`.
  - The docs show dot notation inside `mcp_servers` only with `enabled`. Setting `url` the same way follows the documented rule; confirmed on 2026-12-14 with codex-cli 0.177.4. `codex exec` with the app's `-c` overrides and `KNBUN_SESSION_TOKEN` connected, read the briefing, posted a thought, attached a link and completed the session.
  - Codex asks before each MCP tool call by default (`codex exec` cannot ask, so it cancels them). The command pre-approves the four session tools one by one, with `tools.<tool>.approval_mode` (`McpServerToolConfig` in codex-rs/config/src/mcp_types.rs), and never with the server-wide `default_tools_approval_mode`. Confirmed with `codex exec` and no other approval flags: the session completed, and `create_issue` was refused.
  - Codex passed the session id from the prompt as an argument to `get_session_context`, which takes none, and retried. The prompt now says to call it with no arguments.
- **Conductor.**
  - `conductor://prompt=<prompt>&path=<repo path>&branch=<branch name>` opens the new-workspace composer with the prompt filled in ([Deep links](https://www.conductor.build/docs/reference/deep-links), as indexed by [Conductor's llms.txt](https://www.conductor.build/llms.txt)). Other links cover Linear issues and plans.
  - No parameter takes MCP servers, headers or environment variables. A deep link could carry the prompt but not the session token, so under D10 it is dropped. The copied Claude Code command still works in a Conductor terminal.
- **t3code.**
  - `t3code://threads/<env>/<threadId>` navigates to an existing thread. Even that was unreliable on the desktop app until late 2026 ([pingdotgg/t3code#4996](https://github.com/pingdotgg/t3code/issues/4996), [#9745](https://github.com/pingdotgg/t3code/issues/9745), [#7180](https://github.com/pingdotgg/t3code/pull/7180)).
  - No link starts a new thread with a prompt or MCP config. Dropped under D10.
