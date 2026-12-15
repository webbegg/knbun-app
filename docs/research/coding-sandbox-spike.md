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
7. **Open: the messaging socket.** A sandboxed command can see Claude Code's messaging socket and token. It is the agent's own Claude Code process; whether a command could use it to run something outside the sandbox was not established. `allowUnsandboxedCommands: false` is set. To settle in T2's live run: a command that tries to use the socket must not run anything unsandboxed. Until then, this is the main residual risk.

## The worktree question

`git worktree add -b knbun/<issue>-<id> <path> <base>` on M3's shallow checkout keeps working after the checkout is refreshed to a newer remote HEAD: the worktree keeps its base commit and its changes. Coding sessions use worktrees (D6); per-session clones are not needed.
