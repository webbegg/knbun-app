import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Cause, Effect, Exit, Scope } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitEnv, makeRepoCheckouts, PRODUCTION_PROTOCOLS, RepoUnavailable, resolveReposDir } from './checkouts'
import type { RepoCheckoutsShape } from './checkouts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

let root: string
let reposDir: string
/** Remote URL (as a project stores it) → local bare repository. */
const remotes = new Map<string, string>()

/** A bare repository with one commit, reachable as `url` through the test seam. */
function makeRemote(url: string, files: Record<string, string> = { 'README.md': 'hello' }) {
  const bare = join(root, `remote-${remotes.size}.git`)
  const work = join(root, `work-${remotes.size}`)
  git(root, 'init', '-q', '--bare', '-b', 'main', bare)
  git(root, 'init', '-q', '-b', 'main', work)
  git(work, 'config', 'user.email', 't@t.test')
  git(work, 'config', 'user.name', 'T')
  git(work, 'remote', 'add', 'origin', bare)
  remotes.set(url, bare)
  const commit = (changes: Record<string, string>, link?: [string, string]) => {
    for (const [name, content] of Object.entries(changes)) writeFileSync(join(work, name), content)
    if (link) symlinkSync(link[1], join(work, link[0]))
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', 'change')
    git(work, 'push', '-q', 'origin', 'main')
    return git(work, 'rev-parse', 'HEAD')
  }
  const first = commit(files)
  return { bare, first, commit }
}

function service(options: { seam?: boolean } = {}): RepoCheckoutsShape {
  return makeRepoCheckouts({
    reposDir,
    timeoutMs: 20_000,
    ...(options.seam === false
      ? {}
      : { transport: { remote: (url: string) => remotes.get(url) ?? url, allowProtocol: 'file' } })
  })
}

const project = (repoUrl: string | null, id = 'p1') => ({ workspaceId: 'w1', id, repoUrl })

/** Runs `checkoutFor` in a scope the test closes when it wants (the run ending). */
async function open(repos: RepoCheckoutsShape, p: ReturnType<typeof project>) {
  const scope = Effect.runSync(Scope.make())
  const exit = await Effect.runPromiseExit(Scope.provide(repos.checkoutFor(p), scope))
  return { exit, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) }
}

async function checkout(repos: RepoCheckoutsShape, p: ReturnType<typeof project>) {
  const { exit, close } = await open(repos, p)
  if (Exit.isFailure(exit)) throw new Error(`checkout failed: ${String(exit.cause)}`)
  return { ...exit.value, close }
}

async function failure(repos: RepoCheckoutsShape, p: ReturnType<typeof project>) {
  const { exit, close } = await open(repos, p)
  await close()
  if (Exit.isSuccess(exit)) throw new Error('expected RepoUnavailable')
  const error = Cause.squash(exit.cause)
  expect(error).toBeInstanceOf(RepoUnavailable)
  return error as RepoUnavailable
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'knbun-checkouts-'))
  reposDir = join(root, 'repos')
  remotes.clear()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('RepoCheckouts', () => {
  it('clones a project once into <reposDir>/<workspaceId>/<projectId>', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    const repos = service()
    const c = await checkout(repos, project('https://example.test/acme/app'))
    expect(c.path).toBe(join(reposDir, 'w1', 'p1'))
    expect(c.commit).toBe(remote.first)
    expect(readFileSync(join(c.path, 'README.md'), 'utf8')).toBe('hello')
    expect(git(c.path, 'rev-list', '--count', 'HEAD')).toBe('1')
    await c.close()
  })

  it('refreshes to the remote\'s new commit on the next use, dropping local changes', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    const repos = service()
    const first = await checkout(repos, project('https://example.test/acme/app'))
    writeFileSync(join(first.path, 'stray.txt'), 'x')
    await first.close()
    const second = remote.commit({ 'README.md': 'changed' })
    const c = await checkout(repos, project('https://example.test/acme/app'))
    expect(c.commit).toBe(second)
    expect(readFileSync(join(c.path, 'README.md'), 'utf8')).toBe('changed')
    expect(existsSync(join(c.path, 'stray.txt'))).toBe(false)
    await c.close()
  })

  it('removes the checkout and clones again when the project\'s URL changed', async () => {
    makeRemote('https://example.test/acme/app', { 'a.txt': 'old' })
    const other = makeRemote('https://example.test/acme/other', { 'b.txt': 'new' })
    const repos = service()
    await (await checkout(repos, project('https://example.test/acme/app'))).close()
    const c = await checkout(repos, project('https://example.test/acme/other'))
    expect(c.commit).toBe(other.first)
    expect(existsSync(join(c.path, 'a.txt'))).toBe(false)
    expect(readFileSync(join(c.path, 'b.txt'), 'utf8')).toBe('new')
    await c.close()
  })

  it('resets a checkout a run left dirty, and says it was dirty', async () => {
    makeRemote('https://example.test/acme/app')
    const repos = service()
    const c = await checkout(repos, project('https://example.test/acme/app'))
    expect(await Effect.runPromise(repos.ensureClean(c.path))).toBe(false)
    writeFileSync(join(c.path, 'README.md'), 'edited')
    writeFileSync(join(c.path, 'new.txt'), 'x')
    expect(await Effect.runPromise(repos.ensureClean(c.path))).toBe(true)
    expect(git(c.path, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(c.path, 'README.md'), 'utf8')).toBe('hello')
    await c.close()
  })

  it('fails with RepoUnavailable for a failing remote, and leaves no partial checkout', async () => {
    remotes.set('https://example.test/acme/gone', join(root, 'missing.git'))
    const error = await failure(service(), project('https://example.test/acme/gone'))
    expect(error.reason).toMatch(/clone/i)
    expect(existsSync(join(reposDir, 'w1', 'p1'))).toBe(false)
  })

  it('fails with RepoUnavailable for a project without a repository URL', async () => {
    expect((await failure(service(), project(null))).reason).toMatch(/no repository/i)
  })

  it('refuses a file: URL and a local path without the test seam', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    await failure(service({ seam: false }), project(`file://${remote.bare}`))
    await failure(service({ seam: false }), project(remote.bare, 'p2'))
    expect(existsSync(join(reposDir, 'w1'))).toBe(false)
  })

  it('has git itself refuse a local remote under the production protocols', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    const repos = makeRepoCheckouts({ reposDir, transport: { remote: () => remote.bare, allowProtocol: PRODUCTION_PROTOCOLS } })
    expect((await failure(repos, project('https://example.test/acme/app'))).reason).toMatch(/clone/i)
    expect(existsSync(join(reposDir, 'w1', 'p1'))).toBe(false)
  })

  it('refuses unsafe workspace or project ids as path parts', async () => {
    makeRemote('https://example.test/acme/app')
    await failure(service(), { workspaceId: '..', id: 'p1', repoUrl: 'https://example.test/acme/app' })
    await failure(service(), { workspaceId: 'w1', id: '../x', repoUrl: 'https://example.test/acme/app' })
  })

  it('serialises concurrent first uses of one checkout (both get the one clone)', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    const repos = service()
    const [a, b] = await Promise.all([
      checkout(repos, project('https://example.test/acme/app')),
      checkout(repos, project('https://example.test/acme/app'))
    ])
    expect(a.commit).toBe(remote.first)
    expect(b.commit).toBe(remote.first)
    await a.close()
    await b.close()
  })

  it('gives a second user of an in-use checkout the same files, unrefreshed, until both are done', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    const repos = service()
    const a = await checkout(repos, project('https://example.test/acme/app'))
    const second = remote.commit({ 'README.md': 'changed' })
    const b = await checkout(repos, project('https://example.test/acme/app'))
    expect(b.commit).toBe(remote.first)
    expect(readFileSync(join(b.path, 'README.md'), 'utf8')).toBe('hello')
    await a.close()
    const stillShared = await checkout(repos, project('https://example.test/acme/app'))
    expect(stillShared.commit).toBe(remote.first)
    await stillShared.close()
    await b.close()
    const fresh = await checkout(repos, project('https://example.test/acme/app'))
    expect(fresh.commit).toBe(second)
    await fresh.close()
  })

  it('checks out a committed symlink as a plain file, so nothing can follow it out', async () => {
    const remote = makeRemote('https://example.test/acme/app')
    remote.commit({}, ['escape', '/etc/passwd'])
    const c = await checkout(service(), project('https://example.test/acme/app'))
    const stat = lstatSync(join(c.path, 'escape'))
    expect(stat.isSymbolicLink()).toBe(false)
    expect(readFileSync(join(c.path, 'escape'), 'utf8')).toBe('/etc/passwd')
    await c.close()
  })
})

describe('gitEnv', () => {
  it('never prompts, runs ssh in batch mode and allows only the given protocols', () => {
    const env = gitEnv('https:ssh', { PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/s', ANTHROPIC_API_KEY: 'k', NUXT_SESSION_PASSWORD: 'p' })
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/h',
      SSH_AUTH_SOCK: '/s',
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
      GIT_ALLOW_PROTOCOL: 'https:ssh'
    })
  })
})

describe('resolveReposDir', () => {
  it('defaults under the home directory and expands a leading ~', () => {
    expect(resolveReposDir('', '/home/ana')).toBe('/home/ana/.cache/knbun/repos')
    expect(resolveReposDir('~/repos', '/home/ana')).toBe('/home/ana/repos')
    expect(resolveReposDir('~', '/home/ana')).toBe('/home/ana')
    expect(resolveReposDir('/srv/knbun', '/home/ana')).toBe('/srv/knbun')
  })
})
