import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codeHostEnv, ghRepo, makeCodeHost } from './code-host'

// knbun's code host (M6 S5, D1): knbun itself pushes a coding session's branch and opens the
// draft PR with the workstation's git and gh, outside every agent process.

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'knbun-code-host-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the code host', () => {
  it('names a GitHub repository from its https or ssh URL, and nothing else', () => {
    expect(ghRepo('https://github.com/acme/app.git')).toBe('github.com/acme/app')
    expect(ghRepo('https://github.com/acme/app')).toBe('github.com/acme/app')
    expect(ghRepo('git@github.com:acme/app.git')).toBe('github.com/acme/app')
    expect(ghRepo('ssh://git@ghe.example.com/acme/app.git')).toBe('ghe.example.com/acme/app')
    expect(ghRepo('https://github.com/acme')).toBeNull()
    expect(ghRepo('https://github.com/acme/app/extra')).toBeNull()
    expect(ghRepo('file:///tmp/x')).toBeNull()
  })

  it('passes gh and git only what they need: no app secrets', () => {
    const env = codeHostEnv({ PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/s', GH_TOKEN: 'g', DBUS_SESSION_BUS_ADDRESS: 'unix:x', ANTHROPIC_API_KEY: 'k', NUXT_SESSION_PASSWORD: 'p', NUXT_AGENT_SECRET: 's' })
    expect(env).toMatchObject({ PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/s', GH_TOKEN: 'g', DBUS_SESSION_BUS_ADDRESS: 'unix:x', GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' })
    expect(Object.keys(env)).not.toContain('ANTHROPIC_API_KEY')
    expect(Object.keys(env)).not.toContain('NUXT_SESSION_PASSWORD')
    expect(Object.keys(env)).not.toContain('NUXT_AGENT_SECRET')
  })

  it('pushes the branch from a git directory, with no hooks, and opens a draft PR with gh', async () => {
    const bare = join(root, 'remote.git')
    const work = join(root, 'work')
    git(root, 'init', '-q', '--bare', '-b', 'main', bare)
    git(root, 'init', '-q', '-b', 'main', work)
    writeFileSync(join(work, 'a.txt'), 'a\n')
    git(work, 'add', '-A')
    git(work, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'one')
    git(work, 'branch', 'knbun/eng-1-abc123')
    const marker = join(root, 'hook-ran')
    writeFileSync(join(work, '.git', 'hooks', 'pre-push'), `#!/bin/sh\ntouch ${marker}\n`)
    chmodSync(join(work, '.git', 'hooks', 'pre-push'), 0o755)
    // A fake gh: records its arguments, prints a PR URL.
    const gh = join(root, 'gh')
    writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$@" > ${join(root, 'gh-args')}\necho "Creating draft pull request"\necho https://github.com/acme/app/pull/7\n`)
    chmodSync(gh, 0o755)

    const host = makeCodeHost({ transport: { remote: () => bare, allowProtocol: 'file' }, gh, env: process.env })
    await Effect.runPromise(host.push({ gitDir: join(work, '.git'), branch: 'knbun/eng-1-abc123', repoUrl: 'https://github.com/acme/app.git' }))
    expect(git(bare, 'rev-parse', 'knbun/eng-1-abc123')).toBe(git(work, 'rev-parse', 'HEAD'))
    expect(() => readFileSync(marker)).toThrow()

    const url = await Effect.runPromise(host.openPr({ repoUrl: 'https://github.com/acme/app.git', branch: 'knbun/eng-1-abc123', title: 'ENG-1: Add search', body: 'Resolves ENG-1' }))
    expect(url).toBe('https://github.com/acme/app/pull/7')
    expect(readFileSync(join(root, 'gh-args'), 'utf8').trim().split('\n')).toEqual([
      'pr', 'create', '--draft', '--repo', 'github.com/acme/app', '--head', 'knbun/eng-1-abc123', '--title', 'ENG-1: Add search', '--body', 'Resolves ENG-1'
    ])
  })

  it('reports gh\'s and git\'s own words, not their command lines, even with a long PR body (verify B2)', async () => {
    const gh = join(root, 'gh')
    writeFileSync(gh, '#!/bin/sh\nif [ "$2" = view ]; then exit 1; fi\necho "GraphQL: Resource not accessible by integration (createPullRequest)" >&2\nexit 1\n')
    chmodSync(gh, 0o755)
    const host = makeCodeHost({ transport: { remote: () => join(root, 'missing.git'), allowProtocol: 'file' }, gh, env: process.env })
    const opened = await Effect.runPromise(Effect.flip(host.openPr({ repoUrl: 'https://github.com/acme/app.git', branch: 'b', title: 't', body: 'x'.repeat(2000) })))
    expect(opened.reason).toContain('Resource not accessible by integration')
    expect(opened.reason).not.toContain('xxxx')
    const pushed = await Effect.runPromise(Effect.flip(host.push({ gitDir: join(root, 'nothing'), branch: 'b', repoUrl: 'https://github.com/acme/app.git' })))
    expect(pushed.reason).not.toContain('Command failed')
    expect(pushed.reason).not.toContain('--git-dir')
  })

  /** A gh whose `pr create` fails with `createError`, and whose `pr view` records its arguments and prints `viewJson`. */
  function fakeGh(createError: string, viewJson: string) {
    const gh = join(root, 'gh')
    writeFileSync(gh, `#!/bin/sh\nif [ "$2" = view ]; then printf '%s\\n' "$@" > ${join(root, 'view-args')}; echo '${viewJson}'; exit 0; fi\necho "${createError}" >&2\nexit 1\n`)
    chmodSync(gh, 0o755)
    return makeCodeHost({ gh, env: process.env })
  }
  const pr = { repoUrl: 'https://github.com/acme/app.git', branch: 'knbun/eng-1-abc123', title: 't', body: 'b' }

  it('finds the open PR gh already opened for the branch when creating it again says it exists (a retry after a crash)', async () => {
    const host = fakeGh('a pull request for branch "knbun/eng-1-abc123" into branch "main" already exists:', '{"url":"https://github.com/acme/app/pull/9","state":"OPEN"}')
    expect(await Effect.runPromise(host.openPr(pr))).toBe('https://github.com/acme/app/pull/9')
    expect(readFileSync(join(root, 'view-args'), 'utf8').trim().split('\n')).toEqual(['pr', 'view', 'knbun/eng-1-abc123', '--repo', 'github.com/acme/app', '--json', 'url,state'])
  })

  it('never takes a closed or merged PR for the branch as the one opened (review follow-up)', async () => {
    for (const state of ['CLOSED', 'MERGED']) {
      const host = fakeGh('a pull request for branch already exists', `{"url":"https://github.com/acme/app/pull/9","state":"${state}"}`)
      const failure = await Effect.runPromise(Effect.flip(host.openPr(pr)))
      expect(failure.reason).toContain('already exists')
    }
  })

  it('looks for an existing PR only when gh says one exists, not after any failure (review follow-up)', async () => {
    const host = fakeGh('HTTP 401: Bad credentials', '{"url":"https://github.com/acme/app/pull/9","state":"OPEN"}')
    const failure = await Effect.runPromise(Effect.flip(host.openPr(pr)))
    expect(failure.reason).toContain('Bad credentials')
    expect(existsSync(join(root, 'view-args'))).toBe(false)
  })

  it('fails with git\'s or gh\'s own message, and when gh prints no PR URL', async () => {
    const gh = join(root, 'gh')
    writeFileSync(gh, '#!/bin/sh\necho "a pull request for branch already exists" >&2\nexit 1\n')
    chmodSync(gh, 0o755)
    const host = makeCodeHost({ transport: { remote: () => join(root, 'missing.git'), allowProtocol: 'file' }, gh, env: process.env })
    const pushed = await Effect.runPromise(Effect.flip(host.push({ gitDir: join(root, 'nothing'), branch: 'b', repoUrl: 'https://github.com/acme/app.git' })))
    expect(pushed.reason).toMatch(/^Could not push/)
    const opened = await Effect.runPromise(Effect.flip(host.openPr({ repoUrl: 'https://github.com/acme/app.git', branch: 'b', title: 't', body: 'b' })))
    expect(opened.reason).toContain('already exists')
    writeFileSync(gh, '#!/bin/sh\necho done\n')
    expect((await Effect.runPromise(Effect.flip(host.openPr({ repoUrl: 'https://github.com/acme/app.git', branch: 'b', title: 't', body: 'b' })))).reason).toContain('no PR URL')
    expect((await Effect.runPromise(Effect.flip(host.openPr({ repoUrl: 'https://gitlab.com/acme', branch: 'b', title: 't', body: 'b' })))).reason).toContain('GitHub')
  })
})
