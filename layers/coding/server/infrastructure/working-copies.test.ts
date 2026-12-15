import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Exit, Scope } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeRepoCheckouts } from '#layers/agents/server/repos/checkouts'
import { branchFor, makeWorkingCopies, KNBUN_JSON_MAX } from './working-copies'

// Coding sessions' working copies (M6 S2): a worktree of M3's checkout per session, on its own
// branch, beside the checkout (its refresh cleans untracked files), removed with the session.

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

let root: string
let reposDir: string
let bare: string
let work: string

function push(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) writeFileSync(join(work, name), content)
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'change')
  git(work, 'push', '-q', 'origin', 'main')
  return git(work, 'rev-parse', 'HEAD')
}

const checkouts = () => makeRepoCheckouts({ reposDir, timeoutMs: 20_000, transport: { remote: () => bare, allowProtocol: 'file' } })
const project = { workspaceId: 'w1', id: 'p1', repoUrl: 'https://github.com/acme/app.git' }
/** The project's checkout, held for the duration of `use` (as a run holds it). */
async function withCheckout<A>(use: (checkout: { path: string, commit: string }) => Promise<A>) {
  const scope = Effect.runSync(Scope.make())
  const checkout = await Effect.runPromise(Scope.provide(checkouts().checkoutFor(project), scope))
  try {
    return await use(checkout)
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
  }
}
const copies = () => makeWorkingCopies({ timeoutMs: 20_000 })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'knbun-copies-'))
  reposDir = join(root, 'repos')
  bare = join(root, 'remote.git')
  work = join(root, 'work')
  git(root, 'init', '-q', '--bare', '-b', 'main', bare)
  git(root, 'init', '-q', '-b', 'main', work)
  git(work, 'config', 'user.email', 't@t.test')
  git(work, 'config', 'user.name', 'T')
  git(work, 'remote', 'add', 'origin', bare)
  push({ 'README.md': 'hello\n', 'knbun.json': '{"test":["npm test"]}' })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('working copies', () => {
  it('names the branch after the issue and the session', () => {
    expect(branchFor('ENG-42', '1a2b3c4d-0000')).toBe('knbun/eng-42-1a2b3c')
  })

  it('creates a worktree of the checkout beside it, on its own branch at the checkout\'s commit', async () => {
    const copy = await withCheckout(checkout => Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })))
    expect(copy.path).toBe(join(reposDir, 'w1', 'p1.sessions', 'abc123ff'))
    expect(copy.branch).toBe('knbun/eng-1-abc123')
    expect(readFileSync(join(copy.path, 'README.md'), 'utf8')).toBe('hello\n')
    expect(git(copy.path, 'rev-parse', 'HEAD')).toBe(copy.base)
    expect(git(copy.path, 'branch', '--show-current')).toBe('knbun/eng-1-abc123')
  })

  it('reads knbun.json, null when the repo has none, and refuses one too large or not a file (never ignored)', async () => {
    const copy = await withCheckout(checkout => Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })))
    expect(await Effect.runPromise(copies().readKnbunJson(copy.path))).toBe('{"test":["npm test"]}')
    rmSync(join(copy.path, 'knbun.json'))
    expect(await Effect.runPromise(copies().readKnbunJson(copy.path))).toBeNull()
    writeFileSync(join(copy.path, 'knbun.json'), 'x'.repeat(KNBUN_JSON_MAX + 1))
    expect(await Effect.runPromise(Effect.flip(copies().readKnbunJson(copy.path)))).toMatchObject({ reason: expect.stringContaining('16 KiB') })
    rmSync(join(copy.path, 'knbun.json'))
    mkdirSync(join(copy.path, 'knbun.json'))
    expect(await Effect.runPromise(Effect.flip(copies().readKnbunJson(copy.path)))).toMatchObject({ reason: expect.stringContaining('not a file') })
  })

  it('summarises the changes against its base, new files included', async () => {
    const { copy, checkoutPath } = await withCheckout(async checkout => ({
      copy: await Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })),
      checkoutPath: checkout.path
    }))
    expect(await Effect.runPromise(copies().summary(checkoutPath, copy))).toEqual({ files: 0, insertions: 0, deletions: 0 })
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    writeFileSync(join(copy.path, 'new.txt'), 'a\nb\n')
    expect(await Effect.runPromise(copies().summary(checkoutPath, copy))).toEqual({ files: 2, insertions: 3, deletions: 0 })
  })

  it('reads the changes through the worktree\'s own git directory, never a .git file the agent rewrote (M6 L6)', async () => {
    const { copy, checkoutPath } = await withCheckout(async checkout => ({
      copy: await Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })),
      checkoutPath: checkout.path
    }))
    // A sandboxed command can write anything inside the working copy, its .git file included:
    // here a git directory of its own, whose config runs a command when git reads the index.
    const marker = join(root, 'escaped')
    const evil = join(copy.path, 'evil')
    git(root, 'init', '-q', evil)
    git(evil, 'config', 'core.fsmonitor', `touch ${marker}; false`)
    git(evil, 'config', 'diff.external', `touch ${marker}`)
    git(evil, 'config', 'filter.x.clean', `touch ${marker}; cat`)
    writeFileSync(join(evil, '.gitattributes'), '* filter=x\n')
    writeFileSync(join(evil, 'a.txt'), 'a\n')
    writeFileSync(join(copy.path, '.git'), `gitdir: ${join(evil, '.git')}\n`)
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    const summary = await Effect.runPromise(copies().summary(checkoutPath, copy))
    expect(existsSync(marker)).toBe(false)
    expect(summary.files).toBeGreaterThanOrEqual(1)
    expect(summary.insertions).toBeGreaterThanOrEqual(1)
  })

  it('keeps its base and changes when the checkout is refreshed to a newer commit', async () => {
    const copy = await withCheckout(checkout => Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })))
    writeFileSync(join(copy.path, 'change.txt'), 'mine\n')
    push({ 'README.md': 'hello two\n' })
    const refreshed = await withCheckout(async checkout => checkout.commit)
    expect(refreshed).not.toBe(copy.base)
    expect(git(copy.path, 'rev-parse', 'HEAD')).toBe(copy.base)
    expect(existsSync(join(copy.path, 'change.txt'))).toBe(true)
    expect(await Effect.runPromise(copies().summary(join(reposDir, 'w1', 'p1'), copy))).toMatchObject({ files: 1 })
  })

  it('removes the working copy and its branch, and tolerates one already gone', async () => {
    const { copy, checkoutPath } = await withCheckout(async checkout => ({
      copy: await Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })),
      checkoutPath: checkout.path
    }))
    writeFileSync(join(copy.path, 'change.txt'), 'mine\n')
    await Effect.runPromise(copies().remove(checkoutPath, copy))
    expect(existsSync(copy.path)).toBe(false)
    expect(git(checkoutPath, 'branch', '--list', copy.branch)).toBe('')
    await Effect.runPromise(copies().remove(checkoutPath, copy))
  })

  it('reports a working copy it could not delete instead of failing, so the issue is not blocked (review R4-001)', async () => {
    const { copy, checkoutPath } = await withCheckout(async checkout => ({
      copy: await Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })),
      checkoutPath: checkout.path
    }))
    const locked = join(copy.path, 'locked')
    mkdirSync(locked)
    writeFileSync(join(locked, 'f.txt'), 'x')
    chmodSync(locked, 0o500)
    try {
      await Effect.runPromise(copies().remove(checkoutPath, copy))
      expect(existsSync(join(locked, 'f.txt'))).toBe(true)
    } finally {
      chmodSync(locked, 0o700)
    }
  })
})
