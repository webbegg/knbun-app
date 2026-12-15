import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Cause, Context, Data, Effect, Layer } from 'effect'
import { gitEnv, PRODUCTION_PROTOCOLS } from '#layers/agents/server/repos/checkouts'

/** Why a working copy could not be made or read; the coding session then does not start. */
export class WorkingCopyFailed extends Data.TaggedError('WorkingCopyFailed')<{ readonly reason: string }> {}

/** A coding session's working copy: where it is, its branch, and the commit it started from. */
export interface WorkingCopy {
  readonly path: string
  readonly branch: string
  readonly base: string
}

export interface ChangeSummary {
  readonly files: number
  readonly insertions: number
  readonly deletions: number
}

/** A larger `knbun.json` is not read (M6 S4). */
export const KNBUN_JSON_MAX = 16_384
const GIT_TIMEOUT_MS = 120_000
/** As M3's checkouts: no repository hooks, and committed symlinks become plain files. */
const GIT_CONFIG = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false']

/** `knbun/<identifier>-<6 characters of the session id>`, lowercase (M6 S2). */
export const branchFor = (identifier: string, sessionId: string) => `knbun/${identifier.toLowerCase()}-${sessionId.slice(0, 6)}`

/** Beside the checkout, never inside it: its refresh cleans untracked files (`git clean -ffdx`). */
export const workingCopyPath = (checkoutPath: string, sessionId: string) => join(`${checkoutPath}.sessions`, sessionId)

export interface WorkingCopiesShape {
  /** A worktree of the checkout at its current commit, on a new branch, for the session. */
  readonly create: (checkoutPath: string, session: { sessionId: string, identifier: string }) => Effect.Effect<WorkingCopy, WorkingCopyFailed>
  /** The repo's `knbun.json`, or null when there is none; one too large, or not a file, fails. */
  readonly readKnbunJson: (path: string) => Effect.Effect<string | null, WorkingCopyFailed>
  /** What changed against the base, untracked files included. */
  readonly summary: (checkoutPath: string, copy: WorkingCopy) => Effect.Effect<ChangeSummary, WorkingCopyFailed>
  /** Removes the working copy and its branch; one already gone is fine. */
  readonly remove: (checkoutPath: string, copy: WorkingCopy) => Effect.Effect<void>
}

export class WorkingCopies extends Context.Service<WorkingCopies, WorkingCopiesShape>()('knbun/coding/WorkingCopies') {
  static layer(config: { timeoutMs?: number } = {}) {
    return Layer.sync(WorkingCopies, () => WorkingCopies.of(makeWorkingCopies(config)))
  }
}

function gitMessage(error: unknown): string {
  const stderr = typeof error === 'object' && error !== null && 'stderr' in error ? String(error.stderr) : ''
  return (stderr.trim().split('\n').filter(Boolean).at(-1) ?? (error instanceof Error ? error.message : String(error))).slice(0, 300)
}

export function makeWorkingCopies(config: { timeoutMs?: number } = {}): WorkingCopiesShape {
  const env = gitEnv(PRODUCTION_PROTOCOLS)
  const timeout = config.timeoutMs ?? GIT_TIMEOUT_MS
  const git = (cwd: string, args: string[]) => new Promise<string>((resolve, reject) => {
    execFile('git', [...GIT_CONFIG, ...args], { cwd, env, timeout, killSignal: 'SIGKILL', maxBuffer: 10 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout.trim())
    })
  })
  const failed = (what: string) => (error: unknown) => new WorkingCopyFailed({ reason: `${what}: ${gitMessage(error)}` })

  /**
   * git in a working copy, as knbun (outside the sandbox). The agent can rewrite anything in the
   * working copy, its `.git` file included, so git is pointed at the worktree's own directory in
   * the checkout (which the sandbox can't write) and never discovers one; no fsmonitor runs
   * (`-c` settings reach the git processes it starts too).
   */
  const worktreeGit = async (checkoutPath: string, copy: WorkingCopy) => {
    const gitDir = join(checkoutPath, '.git', 'worktrees', basename(copy.path))
    if (!existsSync(join(gitDir, 'HEAD'))) {
      throw new Error('the working copy\'s git directory is missing')
    }
    return (args: string[]) => git(copy.path, ['-c', 'core.fsmonitor=false', `--git-dir=${gitDir}`, `--work-tree=${copy.path}`, ...args])
  }

  return {
    create: (checkoutPath, { sessionId, identifier }) => Effect.tryPromise({
      try: async () => {
        const path = workingCopyPath(checkoutPath, sessionId)
        const branch = branchFor(identifier, sessionId)
        const base = await git(checkoutPath, ['rev-parse', 'HEAD'])
        await git(checkoutPath, ['worktree', 'add', '-q', '-b', branch, path, base])
        return { path, branch, base }
      },
      catch: failed('Could not make the working copy')
    }),

    readKnbunJson: path => Effect.tryPromise({
      try: async () => {
        const file = join(path, 'knbun.json')
        if (!existsSync(file)) return null
        const info = await stat(file)
        // Never ignored: a session would start without the setup, tests and hosts the repo asked for.
        if (!info.isFile()) throw new KnbunJsonRefused('knbun.json is not a file')
        if (info.size > KNBUN_JSON_MAX) throw new KnbunJsonRefused(`knbun.json is larger than ${KNBUN_JSON_MAX / 1024} KiB`)
        return await readFile(file, 'utf8')
      },
      catch: error => error instanceof KnbunJsonRefused ? new WorkingCopyFailed({ reason: error.message }) : failed('Could not read knbun.json')(error)
    }),

    summary: (checkoutPath, copy) => Effect.tryPromise({
      try: async () => {
        const inCopy = await worktreeGit(checkoutPath, copy)
        // New files count as changes: mark them as intended for the index, without their content.
        await inCopy(['add', '-A', '--intent-to-add'])
        // A repository the agent made inside it is never entered: its config could run commands.
        const lines = (await inCopy(['diff', '--ignore-submodules=all', '--numstat', copy.base])).split('\n').filter(Boolean)
        let insertions = 0
        let deletions = 0
        for (const line of lines) {
          const [added = '0', removed = '0'] = line.split('\t')
          insertions += Number(added) || 0
          deletions += Number(removed) || 0
        }
        return { files: lines.length, insertions, deletions }
      },
      catch: failed('Could not read the changes')
    }),

    remove: (checkoutPath, copy) => Effect.promise(async () => {
      if (existsSync(checkoutPath)) {
        await git(checkoutPath, ['worktree', 'remove', '--force', copy.path]).catch(() => undefined)
        await git(checkoutPath, ['worktree', 'prune']).catch(() => undefined)
        await git(checkoutPath, ['branch', '-D', copy.branch]).catch(() => undefined)
      }
      await rm(copy.path, { recursive: true, force: true })
    }).pipe(
      // Logged, never raised: the session is over either way, and a copy left on disk must not
      // keep its issue from another coding session.
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.logError(`[coding] could not delete the working copy ${copy.path}`, cause))
    )
  }
}

class KnbunJsonRefused extends Error {}
