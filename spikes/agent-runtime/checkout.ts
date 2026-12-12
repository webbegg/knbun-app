// D5: a shallow, read-only checkout of the project's `main` branch, kept
// outside the project under ~/.cache/knbun/repos.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const SOURCE = 'file:///home/mjuan/projects/knbun/knbun-app'
export const CHECKOUT = join(homedir(), '.cache/knbun/repos/knbun-app')

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

export function ensureCheckout(): string {
  if (existsSync(join(CHECKOUT, '.git'))) {
    git(['fetch', '--depth', '1', 'origin', 'main'], CHECKOUT)
    git(['reset', '--hard', 'FETCH_HEAD'], CHECKOUT)
  } else {
    mkdirSync(dirname(CHECKOUT), { recursive: true })
    git(['clone', '--depth', '1', '--branch', 'main', '--single-branch', SOURCE, CHECKOUT])
  }
  return CHECKOUT
}

export function checkoutHead(): string {
  return git(['rev-parse', 'HEAD'], CHECKOUT).trim()
}

export function checkoutClean(): boolean {
  return git(['status', '--porcelain'], CHECKOUT).trim() === ''
}
