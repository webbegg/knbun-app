import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Cause, Context, Data, Effect, Layer } from 'effect'
import { gitEnv, PRODUCTION_PROTOCOLS } from '#layers/agents/server/repos/checkouts'
import { DIFF_FILES_MAX, PATCH_MAX } from '../../shared/api'
import type { CodingDiffFile } from '../../shared/api'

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

export interface WorkingCopyDiff {
  readonly files: CodingDiffFile[]
  readonly totals: ChangeSummary
}

/** knbun's commit of the changes (M6 S5, D8): `committed` also when an earlier attempt made it. */
export type CommitResult = { type: 'committed' } | { type: 'nothing' } | { type: 'nested', paths: string[] }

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
  /** Each changed file against the base, untracked ones included, with its patch unless binary or too large (M6 S5). */
  readonly diff: (checkoutPath: string, copy: WorkingCopy) => Effect.Effect<WorkingCopyDiff, WorkingCopyFailed>
  /**
   * Commits every change on the copy's branch as `author` (author and committer), no hooks run.
   * A repository the agent made inside the copy is never committed: `nested` then, nothing done.
   */
  readonly commit: (checkoutPath: string, copy: WorkingCopy, commit: { title: string, body: string, author: { name: string, email: string } }) => Effect.Effect<CommitResult, WorkingCopyFailed>
  /** The worktree's own git directory in the checkout, which the sandbox can't write. */
  readonly gitDir: (checkoutPath: string, copy: WorkingCopy) => string
  /** Removes the working copy and its branch; one already gone is fine. */
  readonly remove: (checkoutPath: string, copy: WorkingCopy) => Effect.Effect<void>
}

export class WorkingCopies extends Context.Service<WorkingCopies, WorkingCopiesShape>()('knbun/coding/WorkingCopies') {
  static layer(config: WorkingCopiesConfig = {}) {
    return Layer.sync(WorkingCopies, () => WorkingCopies.of(makeWorkingCopies(config)))
  }
}

export interface WorkingCopiesConfig {
  timeoutMs?: number
  /** Where git's environment is picked from; default `process.env`. */
  env?: NodeJS.ProcessEnv
}

/** git's own last words (its stderr), never its command line, which holds knbun's paths. */
function gitMessage(error: unknown): string {
  const failure = (typeof error === 'object' && error !== null ? error : {}) as { stderr?: unknown, code?: unknown, killed?: boolean, message?: unknown }
  const said = String(failure.stderr ?? '').trim().split('\n').filter(Boolean).at(-1)
  if (said) return said.slice(0, 300)
  if (failure.killed) return 'git took too long and was stopped'
  if (typeof failure.code === 'number') return `git exited with code ${failure.code}`
  // A failure of knbun's own (no git process), whose message holds no command line.
  return (error instanceof Error && !error.message.startsWith('Command failed') ? error.message : 'git failed').slice(0, 300)
}

/** `added\tdeleted\tpath` (the path may hold tabs); `-` counts for a binary file; an empty path for a rename. */
function numstatRecord(record: string): { added: string, removed: string, path: string } {
  const first = record.indexOf('\t')
  const second = record.indexOf('\t', first + 1)
  return { added: record.slice(0, first), removed: record.slice(first + 1, second), path: record.slice(second + 1) }
}

/** Each working copy's (git directory's) last git call: knbun's git runs one at a time on each. */
const queues = new Map<string, Promise<unknown>>()
function oneAtATime<A>(key: string, run: () => Promise<A>): Promise<A> {
  const previous = queues.get(key) ?? Promise.resolve()
  const next = previous.then(run, run)
  const settled = next.catch(() => undefined)
  queues.set(key, settled)
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  return next
}

/** A tree's or index's submodule links (`-z` listing), by path: their commit. */
function gitlinks(listing: string, shaField: number): Map<string, string> {
  const links = new Map<string, string>()
  for (const line of listing.split('\0')) {
    if (!line.startsWith('160000 ')) continue
    const tab = line.indexOf('\t')
    links.set(line.slice(tab + 1), line.slice(0, tab).split(' ')[shaField]!)
  }
  return links
}

export function makeWorkingCopies(config: WorkingCopiesConfig = {}): WorkingCopiesShape {
  const env = gitEnv(PRODUCTION_PROTOCOLS, config.env)
  const timeout = config.timeoutMs ?? GIT_TIMEOUT_MS
  const git = (cwd: string, args: string[], options: { maxBuffer?: number, env?: Record<string, string>, raw?: boolean } = {}) => new Promise<string>((resolve, reject) => {
    execFile('git', [...GIT_CONFIG, ...args], { cwd, env: { ...env, ...options.env }, timeout, killSignal: 'SIGKILL', maxBuffer: options.maxBuffer ?? 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }))
      else resolve(options.raw ? stdout : stdout.trim())
    })
  })
  const gitDirOf = (checkoutPath: string, copy: WorkingCopy) => join(checkoutPath, '.git', 'worktrees', basename(copy.path))
  const failed = (what: string) => (error: unknown) => new WorkingCopyFailed({ reason: `${what}: ${gitMessage(error)}` })

  /**
   * git in a working copy, as knbun (outside the sandbox). The agent can rewrite anything in the
   * working copy, its `.git` file included, so git is pointed at the worktree's own directory in
   * the checkout (which the sandbox can't write) and never discovers one; no fsmonitor runs
   * (`-c` settings reach the git processes it starts too).
   */
  const worktreeGit = async (checkoutPath: string, copy: WorkingCopy) => {
    const gitDir = gitDirOf(checkoutPath, copy)
    if (!existsSync(join(gitDir, 'HEAD'))) {
      throw new Error('the working copy\'s git directory is missing')
    }
    // Pathspecs are literal (a file the agent named `*` is one file); no diff driver, external
    // diff or text conversion runs on the agent's files; and neither the workstation's nor the
    // system's git config is read, so none of their filters (git-lfs and the like) can be picked
    // by a `.gitattributes` the agent wrote. The commit's identity comes in the environment.
    const isolated = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    return (args: string[], options: Parameters<typeof git>[2] = {}) => oneAtATime(gitDir, async () => {
      try {
        return await git(copy.path, ['-c', 'core.fsmonitor=false', '-c', 'diff.external=', '--literal-pathspecs', `--git-dir=${gitDir}`, `--work-tree=${copy.path}`, ...args], { ...options, env: { ...isolated, ...options.env } })
      } catch (error) {
        // A git stopped on timeout can't remove the locks it held (the index; a commit's HEAD and
        // branch), and every later git on the working copy would fail on them. Only knbun runs
        // git here (the sandbox can't write the checkout), one at a time per working copy, and
        // the branch is this copy's alone, so the locks are the stopped git's.
        // (A git stopped for its output's size is not this: its read took no lock.)
        const failure = error as { killed?: boolean, code?: unknown }
        if (failure.killed && failure.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          const locks = [join(gitDir, 'index.lock'), join(gitDir, 'HEAD.lock'), join(checkoutPath, '.git', 'refs', 'heads', `${copy.branch}.lock`)]
          await Promise.all(locks.map(lock => rm(lock, { force: true })))
        }
        throw error
      }
    })
  }
  const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '-M']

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

    diff: (checkoutPath, copy) => Effect.tryPromise({
      try: async () => {
        const inCopy = await worktreeGit(checkoutPath, copy)
        await inCopy(['add', '-A', '--intent-to-add'])
        const statuses = (await inCopy(['diff', ...DIFF, '-z', '--name-status', copy.base], { raw: true })).split('\0')
        const counts = (await inCopy(['diff', ...DIFF, '-z', '--numstat', copy.base], { raw: true })).split('\0')
        const files: Array<{ -readonly [K in keyof CodingDiffFile]: CodingDiffFile[K] }> = []
        for (let i = 0; i < statuses.length - 1;) {
          const code = statuses[i++]!
          const renamed = code.startsWith('R')
          const oldPath = renamed ? statuses[i++]! : null
          const path = statuses[i++]!
          const status = renamed ? 'renamed' : code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified'
          files.push({ path, oldPath, status, insertions: 0, deletions: 0, binary: false, patch: null, tooLarge: false })
        }
        const byPath = new Map(files.map(file => [file.path, file]))
        // `added\tdeleted\tpath`, or for a rename `added\tdeleted\t` then the old and new paths.
        for (let i = 0; i < counts.length - 1;) {
          const { added, removed, path } = numstatRecord(counts[i++]!)
          const target = path === '' ? (i++, counts[i++]!) : path
          const file = byPath.get(target)
          if (!file) continue
          Object.assign(file, added === '-' ? { binary: true } : { insertions: Number(added) || 0, deletions: Number(removed) || 0 })
        }
        // Every file is listed, as Open PR commits every one (D8); patches are read for the first
        // DIFF_FILES_MAX only (setup's untracked output can be thousands), the rest too large.
        const totals = files.reduce((sum, f) => ({ files: sum.files + 1, insertions: sum.insertions + f.insertions, deletions: sum.deletions + f.deletions }), { files: 0, insertions: 0, deletions: 0 })
        for (const [index, file] of files.entries()) {
          if (file.binary) continue
          if (index >= DIFF_FILES_MAX) {
            file.tooLarge = true
            continue
          }
          try {
            file.patch = await inCopy(['diff', ...DIFF, copy.base, '--', ...file.oldPath === null ? [] : [file.oldPath], file.path], { maxBuffer: PATCH_MAX, raw: true })
          } catch (error) {
            if ((error as { code?: unknown }).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error
            file.tooLarge = true
          }
        }
        return { files, totals }
      },
      catch: failed('Could not read the changes')
    }),

    commit: (checkoutPath, copy, { title, body, author }) => Effect.tryPromise({
      try: async (): Promise<CommitResult> => {
        const inCopy = await worktreeGit(checkoutPath, copy)
        await inCopy(['add', '-A'])
        // A repository inside the copy is staged as a link to its commit: its content would not
        // be in the PR, its own git config is never to be trusted, and the diff never enters it,
        // so the person can't see it. A link added, moved to another commit or removed (a
        // submodule's included) is refused, the index left as it was.
        const inBase = gitlinks(await inCopy(['ls-tree', '-r', '-z', copy.base], { raw: true }), 2)
        const staged = gitlinks(await inCopy(['ls-files', '-s', '-z'], { raw: true }), 1)
        const nested = [...new Set([...inBase.keys(), ...staged.keys()])].filter(path => inBase.get(path) !== staged.get(path))
        if (nested.length > 0) {
          await inCopy(['reset', '-q'])
          return { type: 'nested', paths: nested.sort() }
        }
        if ((await inCopy(['diff', '--cached', '--name-only', '-z', '--no-ext-diff', 'HEAD'], { raw: true })) === '') {
          return (await inCopy(['rev-parse', 'HEAD'])) === copy.base ? { type: 'nothing' } : { type: 'committed' }
        }
        const who = { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email }
        await inCopy(['-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', title, ...body.trim() ? ['-m', body] : []], { env: who })
        return { type: 'committed' }
      },
      catch: failed('Could not commit the changes')
    }),

    gitDir: gitDirOf,

    // After every git already queued on the copy (a diff or commit in flight), never beside one.
    remove: (checkoutPath, copy) => Effect.promise(() => oneAtATime(gitDirOf(checkoutPath, copy), async () => {
      if (existsSync(checkoutPath)) {
        await git(checkoutPath, ['worktree', 'remove', '--force', copy.path]).catch(() => undefined)
        await git(checkoutPath, ['worktree', 'prune']).catch(() => undefined)
        await git(checkoutPath, ['branch', '-D', copy.branch]).catch(() => undefined)
      }
      await rm(copy.path, { recursive: true, force: true })
    })).pipe(
      // Logged, never raised: the session is over either way, and a copy left on disk must not
      // keep its issue from another coding session.
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.logError(`[coding] could not delete the working copy ${copy.path}`, cause))
    )
  }
}

class KnbunJsonRefused extends Error {}
