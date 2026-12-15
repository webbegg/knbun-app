import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { Effect, Layer } from 'effect'
import type { Context } from 'effect'
import { gitEnv, PRODUCTION_PROTOCOLS } from '#layers/agents/server/repos/checkouts'
import type { Transport } from '#layers/agents/server/repos/checkouts'
import { CodeHost, CodeHostFailed } from '../domain/ports'

// The production code host (M6 S5, D1): the workstation's git pushes and its gh opens the draft
// PR, run by knbun, never by an agent. Only what they need of knbun's environment is passed.

const TIMEOUT_MS = 120_000
/** What gh needs to find its login (its config, or the system keyring) and its host. */
const GH_ENV = ['XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST', 'GH_CONFIG_DIR'] as const

/**
 * git's environment (M3's: no app secrets, no prompts, only the allowed protocols) plus gh's
 * login: an https push asks gh for credentials when the workstation set it up as git's helper.
 */
export function codeHostEnv(source: NodeJS.ProcessEnv = process.env, allowProtocol = PRODUCTION_PROTOCOLS): Record<string, string> {
  const env = gitEnv(allowProtocol, source)
  for (const key of GH_ENV) {
    const value = source[key]
    if (value !== undefined) env[key] = value
  }
  return { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
}

/** `HOST/OWNER/REPO` for gh's `--repo`, from an https or ssh URL; null when it names no repository. */
export function ghRepo(repoUrl: string): string | null {
  const scp = /^[\w.-]+@([\w.-]+):([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repoUrl)
  if (scp) return `${scp[1]}/${scp[2]}/${scp[3]}`
  let url: URL
  try {
    url = new URL(repoUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'ssh:') return null
  const parts = url.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').split('/')
  return parts.length === 2 && parts.every(part => /^[\w.-]+$/.test(part)) ? `${url.hostname}/${parts[0]}/${parts[1]}` : null
}

/** The program's own last words (its stderr), never its command line (the PR body, knbun's paths). */
function lastLine(error: unknown, program: string): string {
  const failure = (typeof error === 'object' && error !== null ? error : {}) as { stderr?: unknown, code?: unknown, killed?: boolean }
  const said = String(failure.stderr ?? '').trim().split('\n').filter(Boolean).at(-1)
  if (said) return said.slice(0, 300)
  if (failure.killed) return `${program} took too long and was stopped`
  return typeof failure.code === 'number' ? `${program} exited with code ${failure.code}` : `${program} could not run`
}

/** The URL in gh's `--json url,state` answer when the PR is open; null otherwise. */
function openPrUrl(out: string): string | null {
  try {
    const pr = JSON.parse(out) as { url?: unknown, state?: unknown }
    return pr.state === 'OPEN' && typeof pr.url === 'string' && /^https:\/\/\S+$/.test(pr.url) ? pr.url : null
  } catch {
    return null
  }
}

export function makeCodeHost(config: { transport?: Transport, gh?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number } = {}): Context.Service.Shape<typeof CodeHost> {
  const transport = config.transport ?? { remote: (url: string) => url, allowProtocol: PRODUCTION_PROTOCOLS }
  const env = codeHostEnv(config.env, transport.allowProtocol)
  const timeout = config.timeoutMs ?? TIMEOUT_MS
  const run = (file: string, args: string[], cwd: string) => new Promise<string>((resolve, reject) => {
    execFile(file, args, { cwd, env, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => error ? reject(Object.assign(error, { stderr })) : resolve(stdout))
  })

  return {
    push: ({ gitDir, branch, repoUrl }) => Effect.tryPromise({
      // From the worktree's own git directory (in the checkout, which no agent can write); no
      // hooks; only this branch, to a branch of the same name.
      try: () => run('git', [
        '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', `--git-dir=${gitDir}`,
        'push', '--no-verify', '-q', transport.remote(repoUrl), `refs/heads/${branch}:refs/heads/${branch}`
      ], tmpdir()),
      catch: error => new CodeHostFailed({ reason: `Could not push ${branch}: ${lastLine(error, 'git')}` })
    }).pipe(Effect.asVoid),

    openPr: ({ repoUrl, branch, title, body }) => Effect.gen(function* () {
      const repo = ghRepo(repoUrl)
      if (repo === null) {
        return yield* new CodeHostFailed({ reason: `knbun opens PRs with gh, on GitHub; ${repoUrl} names no GitHub repository` })
      }
      const gh = config.gh ?? 'gh'
      const urlIn = (out: string) => out.trim().split('\n').map(line => line.trim()).reverse().find(line => /^https:\/\/\S+$/.test(line))
      const created = yield* Effect.tryPromise({
        try: () => run(gh, ['pr', 'create', '--draft', '--repo', repo, '--head', branch, '--title', title, '--body', body], tmpdir()),
        catch: error => new CodeHostFailed({ reason: `gh could not open the PR: ${lastLine(error, 'gh')}` })
      }).pipe(
        // When gh says a PR for the branch exists, the open one gh made on an earlier press (knbun
        // stopped before recording it) is the PR: the branch is knbun's own. A closed or merged
        // one is not, and no other failure is looked past.
        Effect.catch(failure => !/already exists/i.test(failure.reason)
          ? Effect.fail(failure)
          : Effect.tryPromise({
              try: () => run(gh, ['pr', 'view', branch, '--repo', repo, '--json', 'url,state'], tmpdir()),
              catch: () => failure
            }).pipe(Effect.flatMap((out) => {
              const found = openPrUrl(out)
              return found === null ? Effect.fail(failure) : Effect.succeed(found)
            })))
      )
      const url = urlIn(created)
      if (url === undefined) {
        return yield* new CodeHostFailed({ reason: 'gh printed no PR URL' })
      }
      return url
    })
  }
}

export const codeHostLayer = (config: Parameters<typeof makeCodeHost>[0] = {}) => Layer.sync(CodeHost, () => CodeHost.of(makeCodeHost(config)))
