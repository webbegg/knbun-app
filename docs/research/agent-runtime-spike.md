# Agent runtime spike (M0)

This spike checked whether the Claude Agent SDK can run knbun's agents on the owner's workstation, using the Claude subscription login. It ran on 2026-12-12 with `@anthropic-ai/claude-agent-sdk` 0.3.345, model `sonnet` (which resolves to `claude-sonnet-5-5`), Node 26 and Linux x64. The scripts were in `spikes/agent-runtime/` and each run's report in `spikes/agent-runtime/out/*.json`; M3 removed them once its runner replaced them, so read them at the last commit that held them, [`b31c4d1`](https://github.com/webbegg/knbun-app/tree/b31c4d1/spikes/agent-runtime). Each script ran once, and its report was committed as it came out.

> **Re-running `04-mcp.ts`:** the SDK's `tool()` takes a zod schema, and zod is a peer dependency of the SDK (as is `@modelcontextprotocol/sdk`). The app dropped both in the Effect migration (D13), so install them first: `pnpm add -D zod @modelcontextprotocol/sdk`. The other scripts run as they are.

The answer is yes. Every check passed, and the total estimated cost was about $0.21.

## Auth

`01-auth.ts` ran with `ANTHROPIC_API_KEY` removed from the child environment and with `settingSources: []`, so none of the owner's `~/.claude` settings, hooks, plugins or CLAUDE.md were loaded. The run succeeded. The init message reported `apiKeySource: "none"`, which the SDK documents as "no API key in use - e.g. claude.ai OAuth login". The reply was `pong`.

The wrapper removes only `ANTHROPIC_API_KEY`. No other credential variables (`ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX`, cloud tokens) were set on the workstation. For M3 the child process should get an allowlisted environment instead of inheriting everything.

The API-key path was not tested. That was the owner's choice: the workstation has no `ANTHROPIC_API_KEY`. It is the same SDK with one more environment variable, so M3 should check it in one run before relying on it.

The SDK overview says Anthropic does not allow third-party products to offer claude.ai login. knbun is a personal tool used only by its owner, which the milestone accepts (D1). Don't ship it to other users this way.

## Streaming

The committed `auth.json` shows the first message (init) at 493 ms and the result at 2451 ms, with an assistant message in between (`assistantBeforeResult: true`). The total wall time was 3136 ms, including process exit. So messages arrive before the run ends, not in one batch at the end. The reports don't store an arrival time for each message.

The per-message stdout stream was not committed, and it showed more detail:

- In the auth run, the assistant message arrived at about 2.4 s, only a few ms before the result, because a one-word reply is a single turn.
- The research run's 14 messages were spread over its 10 s.
- Subscription runs also emit a `rate_limit_event` message.

Each message is a whole turn: an assistant message or a tool result. For token-by-token text in the session UI, M3 has to turn on the SDK's partial-message option. It should also store an arrival time for each message, which gives it the evidence this spike only partly has.

## Repo research

`02-research.ts` cloned `main` shallowly into `~/.cache/knbun/repos/knbun-app` and asked where team workflow states are defined. The agent had only `Read`, `Grep` and `Glob`, with `permissionMode: 'dontAsk'`. It used five `Grep` calls and cited all of these correctly:

- `layers/workspace/shared/domain.ts:4` (`WORKFLOW_STATE_TYPES`)
- `domain.ts:14` (`DEFAULT_WORKFLOW_STATES`)
- `layers/workspace/server/db/schema.ts:129` (`workflowStates`)

It also said what it had not checked. The checkout was still clean afterwards (`git status --porcelain` empty). The answer took 6 turns, 10.7 s and $0.055, which is cheap enough for automatic triage.

The tools the agent called stayed inside the allowlist, but no run tried a tool outside it. So the spike shows the allowlist was respected, not that it is enforced. Before M3 treats `tools` plus `dontAsk` as a security boundary, it needs one run that asks for `Bash` or `Write` and checks that the call is denied.

## Caps

`03-caps.ts` checked both limits:

- **Turn cap.** With `maxTurns: 2`, the run ended with `error_max_turns`, but the SDK reported `num_turns: 3`, so the count includes the turn that hit the limit. The SDK then throws `Claude Code returned an error result` after it yields the result message. The wrapper catches that and keeps the report.
- **Timeout.** Aborting after 5 s stopped the run at 7004 ms: the child process needs about 2 s to stop. An aborted run produces no result message, so the SDK reports no cost and no turn count. It still spent tokens: this one made a `Glob` call and read a 13 KB result. M3 should store "cost not reported" for aborted sessions, or estimate the cost from the token usage on each assistant message, which the spike did not check. The ~$0.21 total excludes this run.

`maxBudgetUsd: 0.5` was set on every run. No run came close to it, so the budget cap was never triggered. It is unverified which subtype a budget stop ends with, and whether the last turn can go over the cap. Treat it as best-effort until a run with a tiny budget proves it.

## MCP tools

`04-mcp.ts` registered an in-process server with `createSdkMcpServer` (named `knbun`) and one tool, `record_finding`. It pre-approved only `mcp__knbun__record_finding` and gave the run no built-in tools. The agent called the tool once, the handler ran inside the script's process (`handlerCalls: 1`), and the run took 2 turns, 3.0 s and $0.022. An agent can therefore call knbun use cases directly, without going through HTTP.

The `tool()` helper needs a zod raw shape. Its signature is `tool<Schema extends AnyZodRawShape>`, where `AnyZodRawShape = ZodRawShape | ZodRawShape_2` comes from `zod/v3` and `zod/v4` (`sdk.d.ts:135`, `:16`, `:17`). The peer dependency is `zod ^4`. On `main` at `d6d9ee8`, zod is still a dependency.

## References

`05-references.ts` ran one agent per reference, with only `WebFetch` and `WebSearch`:

| Kind | URL | Status | WebFetch chars | What came back |
|---|---|---|---|---|
| article | anthropic.com/engineering/effective-context-engineering-for-ai-agents | read | 1992 | summary of the whole article |
| video | youtube.com/watch?v=jz7MzmzaiFQ | partial | 411 | title and page boilerplate only, no transcript |
| podcast | changelog.com/podcast/600 | read | 670 | summary of the show notes and transcript |
| repo | github.com/pingdotgg/t3code | read | 973 | summary of the README |

`WebFetch` returns a short summary written by a small model, not the page text: 411 to 1992 characters for pages that are much longer. The agent's own `readable` verdict overstates this. It called the podcast "full" based on a 670-character summary. YouTube gives the title only. For M4, a reference has to be fetched and stored by knbun, not left to `WebFetch`.

## Cost and latency

Costs are SDK estimates (`total_cost_usd`). The runs used the subscription, so nothing was billed per token.

| Report | Run | Cost (USD) | Turns | Duration |
|---|---|---|---|---|
| `auth.json` | pong | 0.0036 | 1 | 3.1 s |
| `research.json` | repo question | 0.0550 | 6 | 10.7 s |
| `caps.json` | maxTurns 2 | 0.0231 | 3 | 4.7 s |
| `caps.json` | 5 s timeout | not reported | not reported | 7.0 s |
| `mcp.json` | record_finding | 0.0222 | 2 | 3.0 s |
| `references.json` | 4 references | 0.1064 | 2 each | 33.5 s |

Each run spends about 0.1–0.5 s starting up before its first message.

## Recommendation for M3

1. **Use the Claude Agent SDK as the session runtime (D10 confirmed).** Run it inside the knbun server process on the workstation with the same settings as the spike:
   - `settingSources: []`
   - an explicit `tools` allowlist, with the same names in `allowedTools`
   - `permissionMode: 'dontAsk'`
   - `maxTurns`, `maxBudgetUsd` and an `AbortController` timeout
   - `ANTHROPIC_API_KEY` taken from knbun's config when present, with the subscription login (`apiKeySource: "none"`) as the fallback
2. **Persist the session from the message stream.** Store each SDK message as it arrives, with its arrival time. Map `result.subtype` to the session states: `success` to `complete`, and `error_*` or an abort to `error`. Handle three more cases explicitly:
   - a run that dies with no result message and no abort
   - a timeout as opposed to a user cancel
   - a child process that is still alive after the about 2 s grace period

   Treat an abort as having no cost data.
3. **Expose knbun tools through an in-process `createSdkMcpServer`.** Wrap the existing use cases (issues, documents, findings) rather than the HTTP `/mcp` endpoint, and allow each tool by name. Keep zod 4 in one adapter file that turns knbun's tool definitions into zod shapes. If the Effect migration later drops zod everywhere else, that adapter is the only place that still needs it.
4. **Research runs use a read-only shallow checkout per project.** Clone into `~/.cache/knbun/repos/<project>`, refresh it with fetch plus a reset to `FETCH_HEAD`, and allow only `Read`, `Grep` and `Glob`. Check that it is still clean after the run.
5. **Plan a reference fetcher for M4.** Store each reference's text in knbun: HTML converted to Markdown, YouTube transcripts, GitHub READMEs through the API. Give it to the agent as fenced, untrusted data. `WebFetch` summaries can't be the source of truth, and an agent can't be trusted to judge whether it read a page in full.
6. **Before M3 relies on them, check what this spike did not prove, one run each:**
   - the API key
   - a denied tool under `dontAsk`
   - a `maxBudgetUsd` stop
7. **Add limits across sessions.** Per-run caps don't stop many runs together. M3 needs a concurrency cap for automatic triage, a daily budget, and a defined behaviour when the subscription quota runs out (`rate_limit_event`). As a baseline, this spike's runs took 3–33 s and cost $0.02–0.11 each.

## M3 checks

M3 (`tasks/m3-server-agent.md`, S1) re-checked the points above, and its own assumptions, before building on them. Each check ran once on 2026-12-14 with the same SDK (0.3.345), model `sonnet`, Node 26 and Linux x64, from one scratch script outside the repo that imports the SDK by absolute path. Every run used the subscription login (`apiKeySource: none`), `settingSources: []`, `permissionMode: 'dontAsk'` and the runner's environment allowlist: `PATH`, `HOME`, `LANG` and `TMPDIR` only. The caps were $0.5, 15 turns and 180 s per run. The total estimated cost was about $0.15.

- dontAsk denial: pass, `Bash` listed in `tools` but not in `allowedTools`. The agent called it once, got an error result, and the marker file it was told to create does not exist, $0.033, 2026-12-14.
- error_max_budget_usd: pass, `maxBudgetUsd: 0.0001` on a long essay prompt ended the run with result subtype `error_max_budget_usd`, $0.003, 2026-12-14.
- mcpServers: pass, `mcpServers: { knbun: { type: 'http', url, headers: { Authorization: 'Bearer <session token>' } } }` with only `mcp__knbun__get_session_context` allowed. The tool returned the session and its briefing, and the reply named the session id. It passed against the dev server (`http://localhost:3313/mcp`, $0.029) and the production build (`http://127.0.0.1:3314/mcp`, $0.023), 2026-12-14.
- resume: pass, two runs in the same per-session directory (`$TMPDIR/knbun-sessions/<id>`). The second run used `resume: <first run's session_id>` and recalled a codeword given only in the first, $0.024 for both, 2026-12-14. A later check found that a resumed query's `total_cost_usd` is the SDK session's running total, not the query's own cost: three resumed `haiku` queries answering one word each reported `modelUsage` output tokens of 17, 20 and 23 and costs of $0.00025, $0.00063 and $0.00091. The runner therefore records each run's cost as that total less the session's previous total.
- mcpUrl: pass, `localhost` reaches `/mcp` under both servers, but `127.0.0.1` does not work in dev. Under `pnpm dev --port 3313`, a temporary route showed that Nitro has no `PORT` or `NITRO_PORT`, and `ss` showed it listening on `[::1]:3313` only, so `127.0.0.1` was refused. `node .output/server/index.mjs` with `PORT=3314` sees `PORT`, listens on `*:3314`, and answers on both `127.0.0.1` and `[::1]`. M3's D15 therefore defaults to `http://localhost:${PORT ?? NITRO_PORT ?? 3000}/mcp`: a custom dev port needs `NUXT_AGENT_MCP_URL`, and the runner checks that `/mcp` answers before its first run, 2026-12-14.
- API-key path: untested, no key supplied, 2026-12-14.
- path guard denial: pass, `Read`, `Grep` and `Glob` all pre-approved in `allowedTools`, with a `PreToolUse` hook (`onFailure: 'block'`) that denies any path resolving outside `cwd`. It denied three calls: a `Read` of an absolute path outside `cwd`, a `Read` of a symlink inside `cwd` that points out, and a `Grep` of the outside directory. It allowed the `Read` of a file inside `cwd`. The outside file's secret never appeared in any message. A hook's `deny` wins over `allowedTools`, $0.039, 2026-12-14.
- loopback fetch denial: pass, `WebFetch` pre-approved, with the same hook denying loopback, private and link-local hosts parsed with `new URL()`. Both `http://127.0.0.1:<port>/` and `http://127.1:<port>/` were denied, and the local server saw no request, $0.027, 2026-12-14.
