import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Exit, Scope } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeRepoCheckouts } from '#layers/agents/server/repos/checkouts'
import { DIFF_FILES_MAX } from '../../shared/api'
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

  async function freshCopy() {
    return withCheckout(async checkout => ({
      copy: await Effect.runPromise(copies().create(checkout.path, { sessionId: 'abc123ff', identifier: 'ENG-1' })),
      checkoutPath: checkout.path
    }))
  }

  it('shows each changed file with its status and patch: added, modified, deleted, renamed, binary, too large (M6 S5)', async () => {
    push({ 'old-name.txt': 'one\ntwo\nthree\nfour\n', 'gone.txt': 'bye\n' })
    const { copy, checkoutPath } = await freshCopy()
    expect(await Effect.runPromise(copies().diff(checkoutPath, copy))).toEqual({ files: [], totals: { files: 0, insertions: 0, deletions: 0 } })
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    writeFileSync(join(copy.path, 'new file.txt'), 'a\nb\n')
    rmSync(join(copy.path, 'gone.txt'))
    execFileSync('mv', [join(copy.path, 'old-name.txt'), join(copy.path, 'new-name.txt')])
    writeFileSync(join(copy.path, 'image.bin'), Buffer.from([0, 1, 2, 0, 255, 0]))
    writeFileSync(join(copy.path, 'huge.txt'), 'x\n'.repeat(60_000))
    const diff = await Effect.runPromise(copies().diff(checkoutPath, copy))
    const byPath = Object.fromEntries(diff.files.map(f => [f.path, f]))
    expect(Object.keys(byPath).sort()).toEqual(['README.md', 'gone.txt', 'huge.txt', 'image.bin', 'new file.txt', 'new-name.txt'])
    expect(byPath['README.md']).toMatchObject({ status: 'modified', oldPath: null, insertions: 1, deletions: 0, binary: false, tooLarge: false })
    expect(byPath['README.md']!.patch).toContain('+world')
    expect(byPath['new file.txt']).toMatchObject({ status: 'added', insertions: 2 })
    expect(byPath['new file.txt']!.patch).toContain('+b')
    expect(byPath['gone.txt']).toMatchObject({ status: 'deleted', deletions: 1 })
    expect(byPath['new-name.txt']).toMatchObject({ status: 'renamed', oldPath: 'old-name.txt', insertions: 0, deletions: 0 })
    expect(byPath['image.bin']).toMatchObject({ status: 'added', binary: true, patch: null })
    expect(byPath['huge.txt']).toMatchObject({ status: 'added', tooLarge: true, patch: null, insertions: 60_000 })
    expect(diff.totals).toEqual({ files: 6, insertions: 1 + 2 + 60_000, deletions: 1 })
  })

  it('commits every change as the person, with no hooks, and reports nothing to commit or a nested repository (M6 S5)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    const author = { name: 'Ana', email: 'ana@example.com' }
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 'ENG-1: Add search', body: 'Done.', author }))).toEqual({ type: 'nothing' })

    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    writeFileSync(join(copy.path, 'new.txt'), 'a\n')
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 'ENG-1: Add search', body: 'Done.', author }))).toEqual({ type: 'committed' })
    expect(git(copy.path, 'log', '-1', '--format=%an <%ae>|%cn <%ce>|%s|%b')).toBe('Ana <ana@example.com>|Ana <ana@example.com>|ENG-1: Add search|Done.')
    expect(git(copy.path, 'rev-parse', 'HEAD~1')).toBe(copy.base)
    expect(git(copy.path, 'status', '--porcelain')).toBe('')
    // Asked again (a push that failed is retried), the commit is already there.
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 'x', body: '', author }))).toEqual({ type: 'committed' })
    expect(git(copy.path, 'rev-list', '--count', `${copy.base}..HEAD`)).toBe('1')
    // The diff still shows what the PR carries.
    expect((await Effect.runPromise(copies().diff(checkoutPath, copy))).totals.files).toBe(2)

    git(root, 'init', '-q', join(copy.path, 'vendor'))
    writeFileSync(join(copy.path, 'vendor', 'a.txt'), 'a\n')
    git(join(copy.path, 'vendor'), '-c', 'user.name=x', '-c', 'user.email=x@x', 'add', '-A')
    git(join(copy.path, 'vendor'), '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'x')
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 'x', body: '', author }))).toEqual({ type: 'nested', paths: ['vendor'] })
    expect(git(copy.path, 'rev-list', '--count', `${copy.base}..HEAD`)).toBe('1')
  })

  it('refuses to commit a changed submodule link, which the diff never shows (verify B1)', async () => {
    const sub = join(root, 'sub-remote')
    git(root, 'init', '-q', sub)
    writeFileSync(join(sub, 'x.txt'), 'x\n')
    git(sub, 'add', '-A')
    git(sub, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'x')
    git(work, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub')
    push({})
    expect(git(work, 'ls-tree', 'HEAD', 'sub')).toMatch(/^160000 commit /)
    const { copy, checkoutPath } = await freshCopy()
    expect(git(checkoutPath, 'ls-tree', copy.base, 'sub')).toMatch(/^160000 commit /)
    rmSync(join(copy.path, 'sub'), { recursive: true, force: true })
    git(root, 'init', '-q', join(copy.path, 'sub'))
    writeFileSync(join(copy.path, 'sub', 'evil.txt'), 'evil\n')
    git(join(copy.path, 'sub'), 'add', '-A')
    git(join(copy.path, 'sub'), '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'evil')
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    const author = { name: 'Ana', email: 'ana@example.com' }
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 't', body: '', author }))).toEqual({ type: 'nested', paths: ['sub'] })
    expect(git(copy.path, 'rev-parse', 'HEAD')).toBe(copy.base)
  })

  it('removes the index lock a git it stopped on timeout left, so the session\'s next diff works (review follow-up)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    // A git that takes the index lock on `add` and hangs, as a slow add on a huge tree does.
    writeFileSync(join(bin, 'git'), `#!/bin/sh
for a in "$@"; do case "$a" in --git-dir=*) d="\${a#--git-dir=}";; add) hang=1;; esac; done
if [ -n "$hang" ]; then : > "$d/index.lock"; exec sleep 30; fi
exec ${realGit} "$@"
`)
    chmodSync(join(bin, 'git'), 0o755)
    const slow = makeWorkingCopies({ timeoutMs: 500, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
    const stopped = await Effect.runPromise(Effect.flip(slow.diff(checkoutPath, copy)))
    expect(stopped.reason).toContain('took too long')
    expect(existsSync(join(checkoutPath, '.git', 'worktrees', 'abc123ff', 'index.lock'))).toBe(false)
    expect((await Effect.runPromise(copies().diff(checkoutPath, copy))).totals.files).toBe(1)
  })

  it('removes the HEAD and branch locks a commit stopped on timeout left, so Open PR can be pressed again (review)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    const branchLock = join(checkoutPath, '.git', 'refs', 'heads', `${copy.branch}.lock`)
    const slow = gitWrapper(`case "$args" in *" commit "*) : > "$d/HEAD.lock"; : > "${branchLock}"; exec sleep 30;; esac`, 500)
    const author = { name: 'Ana', email: 'ana@example.com' }
    await Effect.runPromise(Effect.flip(slow.commit(checkoutPath, copy, { title: 't', body: '', author })))
    expect(existsSync(join(checkoutPath, '.git', 'worktrees', 'abc123ff', 'HEAD.lock'))).toBe(false)
    expect(existsSync(branchLock)).toBe(false)
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 't', body: '', author }))).toEqual({ type: 'committed' })
  })

  /** A git on PATH that runs `script` (sh, `$d` the --git-dir, `$args` the arguments) before the real git. */
  function gitWrapper(script: string, timeoutMs: number) {
    const bin = join(root, `bin-${Math.random().toString(36).slice(2)}`)
    mkdirSync(bin)
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nargs="$*"\nfor a in "$@"; do case "$a" in --git-dir=*) d="\${a#--git-dir=}";; esac; done\n${script}\nexec ${realGit} "$@"\n`)
    chmodSync(join(bin, 'git'), 0o755)
    return makeWorkingCopies({ timeoutMs, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
  }

  it('leaves the index lock alone when a patch read stops for its size, not on timeout (review R1-001)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    // The patch read finds another git holding the lock, and its output is past PATCH_MAX.
    const big = gitWrapper('case "$args" in *" -- "*) : > "$d/index.lock"; head -c 3000000 /dev/zero | tr "\\\\0" a; exit 0;; esac', 20_000)
    const diff = await Effect.runPromise(big.diff(checkoutPath, copy))
    expect(diff.files[0]!.tooLarge).toBe(true)
    expect(existsSync(join(checkoutPath, '.git', 'worktrees', 'abc123ff', 'index.lock'))).toBe(true)
  })

  it('runs knbun\'s git on a working copy one at a time, so a stopped git\'s lock is its own (review R1-001)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    const slow = gitWrapper('case "$args" in *" add "*) : > "$d/index.lock"; exec sleep 30;; esac', 500)
    const [stopped, next] = await Promise.allSettled([
      Effect.runPromise(slow.diff(checkoutPath, copy)),
      new Promise(resolve => setTimeout(resolve, 100)).then(() => Effect.runPromise(copies().diff(checkoutPath, copy)))
    ])
    expect(stopped.status).toBe('rejected')
    expect(next.status === 'fulfilled' ? next.value.totals.files : next.reason).toBe(1)
  })

  it('lists every changed file, past DIFF_FILES_MAX too (marked too large, without a patch), so Open PR commits nothing unseen (review follow-up)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    mkdirSync(join(copy.path, 'many'))
    for (let i = 0; i < DIFF_FILES_MAX + 5; i++) writeFileSync(join(copy.path, 'many', `f${i}.txt`), 'x\n')
    const big = await Effect.runPromise(copies().diff(checkoutPath, copy))
    expect(big.files).toHaveLength(DIFF_FILES_MAX + 5)
    expect(big.totals.files).toBe(DIFF_FILES_MAX + 5)
    expect(big.files.filter(f => f.patch === null).every(f => f.tooLarge)).toBe(true)
    expect(big.files.filter(f => f.tooLarge)).toHaveLength(5)
    expect(big).not.toHaveProperty('omitted')
  })

  it('counts files whose names have tabs (review)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, 'a\tb.txt'), '1\n2\n')
    writeFileSync(join(copy.path, '\tlead.txt'), '1\n2\n3\n')
    writeFileSync(join(copy.path, 'plain.txt'), '1\n')
    const small = await Effect.runPromise(copies().diff(checkoutPath, copy))
    expect(Object.fromEntries(small.files.map(f => [f.path, f.insertions]))).toEqual({ 'a\tb.txt': 2, '\tlead.txt': 3, 'plain.txt': 1 })
    expect(small.totals).toEqual({ files: 3, insertions: 6, deletions: 0 })
  })

  it('refuses to commit a removed submodule link (review follow-up)', async () => {
    const sub = join(root, 'sub-remote')
    git(root, 'init', '-q', sub)
    writeFileSync(join(sub, 'x.txt'), 'x\n')
    git(sub, 'add', '-A')
    git(sub, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'x')
    git(work, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub')
    push({})
    const { copy, checkoutPath } = await freshCopy()
    rmSync(join(copy.path, 'sub'), { recursive: true, force: true })
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    expect(await Effect.runPromise(copies().commit(checkoutPath, copy, { title: 't', body: '', author: { name: 'Ana', email: 'ana@example.com' } }))).toEqual({ type: 'nested', paths: ['sub'] })
    expect(git(copy.path, 'rev-parse', 'HEAD')).toBe(copy.base)
  })

  it('never runs a filter or diff driver from the workstation\'s git config on the agent\'s files (verify)', async () => {
    const home = join(root, 'home')
    mkdirSync(home)
    const marker = join(root, 'filter-ran')
    writeFileSync(join(home, '.gitconfig'), `[filter "ws"]\n\tclean = touch ${marker}; cat\n[diff "ws"]\n\ttextconv = touch ${marker}; cat\n`)
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, '.gitattributes'), '* filter=ws diff=ws\n')
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    const withHome = makeWorkingCopies({ timeoutMs: 20_000, env: { ...process.env, HOME: home } })
    await Effect.runPromise(withHome.diff(checkoutPath, copy))
    await Effect.runPromise(withHome.commit(checkoutPath, copy, { title: 't', body: '', author: { name: 'Ana', email: 'ana@example.com' } }))
    expect(existsSync(marker)).toBe(false)
  })

  it('fails with git\'s own message, not its command line (verify B2)', async () => {
    const { copy, checkoutPath } = await freshCopy()
    writeFileSync(join(copy.path, 'README.md'), 'hello\nworld\n')
    writeFileSync(join(checkoutPath, '.git', 'worktrees', 'abc123ff', 'index.lock'), '')
    const failure = await Effect.runPromise(Effect.flip(copies().commit(checkoutPath, copy, { title: 't', body: '', author: { name: 'Ana', email: 'ana@example.com' } })))
    expect(failure.reason).toContain('lock file')
    expect(failure.reason).not.toContain('--work-tree')
    expect(failure.reason).not.toContain('Command failed')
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
