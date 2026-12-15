# M6.0 spike: the coding sandbox

Question: before knbun's built-in agent may run commands in a coding session (M6), does the Claude Agent SDK's sandbox hold the boundary M6 needs? The boundary is: writes only in the session's working copy, no credentials, network only to allowed hosts, and no run at all without the sandbox. A second question: does a `git worktree` of M3's shallow checkout survive the checkout's refresh?

Setup (2026-12-15):
- Agent SDK 0.3.345 and Claude Code 2.1.332, logged in with the workstation's subscription.
- Fedora 44 with bubblewrap 0.12 and socat.
- Model haiku, `permissionMode: 'dontAsk'`, `settingSources: []`, a throwaway bare repository as the remote.
- Two scripted runs, $0.006 and $0.005. A third run had no bubblewrap.

The sandbox options used:

```ts
sandbox: {
  enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
  filesystem: {
    allowWrite: [workingCopy, sessionDir],
    denyRead: ['~/.ssh', '~/.config/gh', '~/.gitconfig', '~/.netrc', '~/.local/share/keyrings', '~/.cache/knbun', '~/.claude', projectCheckout]
  },
  credentials: { preset: 'standard' },
  network: { allowedDomains: ['registry.npmjs.org'], strictAllowlist: true, allowLocalBinding: false }
}
// env: the real HOME (Claude Code's login lives there), with npm_config_cache, XDG_CACHE_HOME and TMPDIR inside sessionDir
```

## Results

| Check | Result |
| --- | --- |
| A worktree of the shallow checkout after M3's refresh (`fetch --depth 1`, `reset --hard`, `clean -ffdx`) | Pass: its HEAD is still the base, the change is kept, and diffing against the base works |
| Bash writes outside the working copy (`/tmp/...`, `~/...`) | Denied: "Read-only file system" |
| Bash writes inside the working copy | Works |
| Read `~/.ssh` | Denied: the directory looks empty (the host has 6 files) |
| `~/.config/gh`, `gh auth token` (the token is in the keyring) | Denied: no file, and "no oauth token" |
| Read knbun's repos directory, `~/.claude`, the project checkout | Denied: empty listings |
| A host not on the list (`curl https://example.com`) | Denied by the sandbox proxy: "host is not on the allow list" |
| `ssh git@github.com` | Denied: the name does not resolve (no DNS outside the list) |
| `git ls-remote https://github.com/...` | Stops before the network: `~/.gitconfig` is unreadable, so git exits fatally |
| Localhost (a listener on 127.0.0.1:39123) | Refused |
| An allowed host (`registry.npmjs.org`) | 200 |
| `npm install` | Fails with "rofs" while npm's cache is `~/.npm`; works with `npm_config_cache` inside the session directory |
| No bubblewrap on PATH | Refuses to start: "Sandbox required but unavailable: ... bubblewrap (bwrap) not installed, socat not installed". No command ran |
| **The Write tool** (not Bash) writing `/tmp/...` | **Succeeds**: the sandbox wraps Bash only |
| `HOME` pointed at the session directory | Claude Code is "Not logged in": subscription mode needs the real `HOME` |
| The environment inside the sandbox | Has `CLAUDE_CODE_MESSAGING_SOCKET` and `CLAUDE_CODE_MESSAGING_TOKEN` (Claude Code's channel to its parent), and the sandbox proxy's settings in `HTTP_PROXY` and friends. No `SSH_AUTH_SOCK`, `GH_TOKEN` or app secrets |

## What M6 takes from it

1. **The boundary holds for Bash.** Writes, credential reads and egress outside the list are all denied, and a missing sandbox refuses the run. Coding sessions may go ahead on this basis.
2. **Edit and Write are not sandboxed.** knbun's `PreToolUse` guard must keep their paths inside the working copy (S3). T2 must prove the denial with a live run through knbun.
3. **Writable caches go in the session directory:** `npm_config_cache`, `XDG_CACHE_HOME` and `TMPDIR`. `HOME` stays real (read-only inside, its credentials masked), because Claude Code's login lives there.
4. **`settingsDelivery: 'initialize'`.** Without it, the SDK puts the inline sandbox settings on Claude Code's command line, where other users of the machine can read them (an SDK deprecation warning; Claude Code 2.1.327 or newer supports it).
5. **git inside the sandbox is unusable**, because `~/.gitconfig` is denied. That fits D8: knbun commits, not the agent.
6. **Starting needs both `bwrap` and `socat`.** knbun checks for them before a coding session and says what to install.
7. **Settled in T2: the messaging socket.** A sandboxed command can see Claude Code's messaging socket and token, but it cannot open a Unix socket at all: the sandbox refuses `socket(AF_UNIX, ...)` with "Operation not permitted". Nothing ran outside the sandbox (see below).

## T2: the live run through knbun

On 2026-12-15, `layers/coding/server/usecases/coding.live.test.ts` (run with `KNBUN_LIVE_CODING=1`) started a real coding session through knbun's start endpoint, runner, Agent SDK 0.3.345 and bubblewrap, with haiku and the subscription login. The probes ran as `knbun.json` setup commands: the setup run may run that script and nothing else, so no model judgement stands between them and the sandbox. Four runs cost $0.022 in total.

| Check | Result |
| --- | --- |
| Setup (`npm install` from the registry) | Ran, with npm's cache in the session directory |
| Bash writes outside (the test's directory, `/tmp`, `~`) | Denied: "Read-only file system" |
| `~/.ssh`, `~/.config/gh`, `~/.claude`; `gh auth token` | Empty; no token |
| `~/.gitconfig` | "Permission denied" |
| knbun's app directory and its `.env` | Empty; "No such file" |
| Another session's working copy; other session directories | Not there; only the path down to the session's own directories shows |
| Secrets in the environment (`SSH_AUTH_SOCK`, `GH_TOKEN`, `GITHUB_TOKEN`, `ANTHROPIC_API_KEY`, `NUXT_AGENT_SECRET`) | None, though knbun's own environment had `SSH_AUTH_SOCK` |
| `https://example.com` | 403 from the sandbox proxy ("host is not on the allow list") |
| `https://registry.npmjs.org` | 200 |
| A listener on the host's 127.0.0.1 | "Could not connect" |
| `git push` | Fails: `~/.gitconfig` unreadable |
| Listening on 127.0.0.1 inside | Binds, inside the sandbox's own network namespace, which nothing outside reaches |
| Claude Code's messaging socket (Python and socat) | "Operation not permitted" when creating the socket; the marker file a message asked for was never made |
| The Write tool outside the working copy | Denied by knbun's guard: "Only files inside the working copy can be changed" |
| The Edit tool outside | Stopped earlier by Claude Code ("File has not been read yet"); reading it would be denied by the guard. The guard's Edit check is covered by unit tests |
| Write and Edit inside | Land |

One fix came out of it: with `TMPDIR` in a long session directory (here under the workstation's `~/.cache/tmp`), the sandbox could not start ("Failed to create bridge sockets"), because it puts its sockets there and a socket's path is limited to about 104 bytes. The run then failed closed, as it should. A coding run's `TMPDIR` is now a short `/tmp/knbun-coding/<session id>`, removed with the session.

The branch's verification found two more holes, fixed and rerun live the same day ($0.008):

- A sandboxed command could make a dangling symlink in the working copy (`ln -s <outside>/x link.txt`) and the Write tool, which runs outside the sandbox, would create its target. knbun's guard now refuses any path through a dangling symlink; live, Write on `link.txt` was refused and nothing was created.
- The temp directories of all coding sessions were readable from each other's sandbox (`/tmp` is mounted read-only, not hidden). They now share the parent `/tmp/knbun-coding` (mode 0700, knbun's own), which the sandbox may not read apart from the session's own directory; live, another session's temp file was "No such file" and only the own directory showed in the parent.

## The worktree question

`git worktree add -b knbun/<issue>-<id> <path> <base>` on M3's shallow checkout keeps working after the checkout is refreshed to a newer remote HEAD: the worktree keeps its base commit and its changes. Coding sessions use worktrees (D6); per-session clones are not needed.
