import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context, Data, Effect, Layer, Schema, Semaphore } from 'effect'
import type { Scope } from 'effect'
import { RepoUrl } from '#layers/projects/shared/projects'

/** Why a project's code can't be checked out; the session then runs without code tools. */
export class RepoUnavailable extends Data.TaggedError('RepoUnavailable')<{ readonly reason: string }> {}

/** A project's code on disk, at the commit it was checked out (or last refreshed) at. */
export interface Checkout {
  readonly path: string
  readonly commit: string
}

export interface CheckoutProject {
  readonly workspaceId: string
  readonly id: string
  readonly repoUrl: string | null
}

/**
 * How git reaches a remote. Production: the project's URL as it is, over `https:ssh` only.
 * Tests swap it to reach a local repository (git counts local paths as `file`).
 */
export interface Transport {
  readonly remote: (repoUrl: string) => string
  readonly allowProtocol: string
}

export interface RepoCheckoutsConfig {
  readonly reposDir: string
  /** Per git call; default 120 s. */
  readonly timeoutMs?: number
  readonly transport?: Transport
  /** Where `gitEnv` picks variables from; default `process.env`. */
  readonly env?: NodeJS.ProcessEnv
}

export interface RepoCheckoutsShape {
  /**
   * Clones the project on first use, refreshes it to the remote's HEAD on later uses, and
   * holds it until the scope closes. While another run holds it, it is shared as it is
   * (never refreshed under a reading run).
   */
  readonly checkoutFor: (project: CheckoutProject) => Effect.Effect<Checkout, RepoUnavailable, Scope.Scope>
  /** Resets a checkout a run changed; `true` when it was dirty. */
  readonly ensureClean: (path: string) => Effect.Effect<boolean, RepoUnavailable>
}

export class RepoCheckouts extends Context.Service<RepoCheckouts, RepoCheckoutsShape>()('knbun/agents/RepoCheckouts') {
  static layer(config: RepoCheckoutsConfig) {
    return Layer.sync(RepoCheckouts, () => RepoCheckouts.of(makeRepoCheckouts(config)))
  }
}

/** Production git transports: never `file` (local paths), `git` or `ext`. */
export const PRODUCTION_PROTOCOLS = 'https:ssh'
const PRODUCTION: Transport = { remote: url => url, allowProtocol: PRODUCTION_PROTOCOLS }
const GIT_TIMEOUT_MS = 120_000
const PASSED_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'SSH_AUTH_SOCK'] as const
/** Every git call: no repository hooks, and committed symlinks become plain files. */
const GIT_CONFIG = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false']
const SAFE_ID = /^[\w-]+$/
const isRepoUrl = Schema.is(RepoUrl)

/** `NUXT_AGENT_REPOS_DIR`, with a leading `~` expanded; empty means `~/.cache/knbun/repos`. */
export function resolveReposDir(configured: string, home = homedir()): string {
  if (!configured) return join(home, '.cache/knbun/repos')
  if (configured === '~') return home
  if (configured.startsWith('~/')) return join(home, configured.slice(2))
  return configured
}

/**
 * The environment of a git call: only what git and the workstation's credentials need
 * (no app secrets), never prompting, ssh in batch mode and only the allowed protocols.
 */
export function gitEnv(allowProtocol: string, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of PASSED_ENV) {
    const value = source[key]
    if (value !== undefined) env[key] = value
  }
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', GIT_ALLOW_PROTOCOL: allowProtocol }
}

/** The last line git wrote to stderr, short enough to show to the agent and the user. */
function gitMessage(error: unknown): string {
  const stderr = typeof error === 'object' && error !== null && 'stderr' in error ? String(error.stderr) : ''
  const line = stderr.trim().split('\n').filter(Boolean).at(-1) ?? (error instanceof Error ? error.message : String(error))
  return line.slice(0, 300)
}

interface Slot {
  readonly lock: Semaphore.Semaphore
  users: number
  remote: string
  commit: string
}

export function makeRepoCheckouts(config: RepoCheckoutsConfig): RepoCheckoutsShape {
  const transport = config.transport ?? PRODUCTION
  const env = gitEnv(transport.allowProtocol, config.env)
  const timeout = config.timeoutMs ?? GIT_TIMEOUT_MS
  const slots = new Map<string, Slot>()

  const git = (cwd: string, args: string[]) => new Promise<string>((resolve, reject) => {
    execFile('git', [...GIT_CONFIG, ...args], { cwd, env, timeout, killSignal: 'SIGKILL', maxBuffer: 10 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout.trim())
    })
  })

  const originOf = (path: string) => git(path, ['remote', 'get-url', 'origin']).catch(() => null)

  /** Brings `path` to the remote's HEAD, cloning when it is missing, broken or another remote's. */
  async function refresh(path: string, remote: string): Promise<string> {
    if (existsSync(path)) {
      if (await originOf(path) === remote) {
        try {
          await git(path, ['fetch', '--depth', '1', '--no-tags', 'origin', 'HEAD'])
          await git(path, ['reset', '--hard', 'FETCH_HEAD'])
          await git(path, ['clean', '-ffdx'])
          return await git(path, ['rev-parse', 'HEAD'])
        } catch (error) {
          throw new RepoUnavailable({ reason: `Could not refresh the repository: ${gitMessage(error)}` })
        }
      }
      await rm(path, { recursive: true, force: true })
    }
    await mkdir(dirname(path), { recursive: true })
    try {
      await git(dirname(path), ['clone', '--depth', '1', '--single-branch', '--no-tags', '--', remote, path])
      return await git(path, ['rev-parse', 'HEAD'])
    } catch (error) {
      await rm(path, { recursive: true, force: true })
      throw new RepoUnavailable({ reason: `Could not clone the repository: ${gitMessage(error)}` })
    }
  }

  const unavailable = (error: unknown) => error instanceof RepoUnavailable ? error : new RepoUnavailable({ reason: gitMessage(error) })

  const slotFor = (path: string) => {
    let slot = slots.get(path)
    if (!slot) {
      slot = { lock: Semaphore.makeUnsafe(1), users: 0, remote: '', commit: '' }
      slots.set(path, slot)
    }
    return slot
  }

  const acquire = (project: CheckoutProject) => Effect.gen(function* () {
    if (!project.repoUrl) return yield* new RepoUnavailable({ reason: 'The project has no repository URL' })
    if (!isRepoUrl(project.repoUrl)) return yield* new RepoUnavailable({ reason: 'The project\'s repository URL is not an https or ssh git URL' })
    if (!SAFE_ID.test(project.workspaceId) || !SAFE_ID.test(project.id)) return yield* new RepoUnavailable({ reason: 'Invalid project' })
    const path = join(config.reposDir, project.workspaceId, project.id)
    const remote = transport.remote(project.repoUrl)
    const slot = slotFor(path)
    return yield* slot.lock.withPermit(Effect.gen(function* () {
      if (slot.users > 0) {
        if (slot.remote !== remote) return yield* new RepoUnavailable({ reason: 'Another run is using this project\'s previous repository' })
        slot.users++
        return { path, commit: slot.commit }
      }
      const commit = yield* Effect.tryPromise({ try: () => refresh(path, remote), catch: unavailable })
      slot.users = 1
      slot.remote = remote
      slot.commit = commit
      return { path, commit }
    }))
  })

  const release = (path: string) => {
    const slot = slots.get(path)
    if (!slot) return Effect.void
    return slot.lock.withPermit(Effect.sync(() => {
      slot.users = Math.max(0, slot.users - 1)
    }))
  }

  return {
    checkoutFor: project => Effect.acquireRelease(acquire(project), checkout => release(checkout.path)),
    ensureClean: path => slotFor(path).lock.withPermit(Effect.tryPromise({
      try: async () => {
        if (await git(path, ['status', '--porcelain']) === '') return false
        await git(path, ['reset', '--hard', 'HEAD'])
        await git(path, ['clean', '-ffdx'])
        return true
      },
      catch: unavailable
    }))
  }
}
