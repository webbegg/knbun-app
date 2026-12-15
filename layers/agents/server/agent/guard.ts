import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { isIP } from 'node:net'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { ToolDecision } from './runtime'

// The runner's `PreToolUse` guard (S5). Hooks run for every tool call, pre-approved ones
// included, and a denial wins over `allowedTools` (proven live by S1(g) and (h)).

const DENY_PATH = 'Only files inside the project checkout can be read'
const DENY_HOST = 'Local and private network addresses can\'t be fetched'

const inside = (root: string, path: string) => path === root || path.startsWith(root + sep)

/** Whether `path` is a symlink whose target does not exist (`existsSync` follows it and says no). */
function danglingLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * `path` with symlinks resolved on its longest existing prefix (the rest kept as written).
 * Throws on a dangling symlink in the way: a write through it would create its target,
 * wherever that is (M6 verify B1).
 */
function realpathOfLongestPrefix(path: string): string {
  let existing = path
  const rest: string[] = []
  while (!existsSync(existing)) {
    if (danglingLink(existing)) throw new Error(`dangling symlink: ${existing}`)
    const parent = dirname(existing)
    if (parent === existing) break
    rest.unshift(existing.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
    existing = parent
  }
  return join(realpathSync(existing), ...rest)
}

/** Whether a glob segment has a glob character that is not escaped (extglob `@(`, `+(`, `!(` included). */
const hasGlob = (segment: string) => /(^|[^\\])[*?[\]{}()]/.test(segment) || /(^|[^\\])[!+@]\(/.test(segment)

/**
 * A glob's fixed start: its leading segments with no unescaped glob character, unescaped
 * (`esc\ape-dir/**` starts at `escape-dir`). Only this part can be resolved; a wildcard
 * that walks into a symlinked directory is not caught here, which is why checkouts have no
 * symlinks (`core.symlinks=false`) and a session's own directory starts empty.
 */
function fixedStart(pattern: string): string {
  const segments = pattern.split('/')
  const first = segments.findIndex(hasGlob)
  const literal = (first === -1 ? segments : segments.slice(0, first)).map(segment => segment.replace(/\\(.)/g, '$1'))
  return literal.join('/') || (pattern.startsWith('/') ? '/' : '.')
}

/**
 * Whether a path argument stays inside `cwd`: relative or absolute-inside, no `..`, no
 * leading `~`, no `{` in a glob, and resolving inside `cwd` with symlinks followed (for a
 * pattern, its fixed start). An absent argument is fine (the tool defaults to `cwd`).
 */
export function pathInside(cwd: string, value: unknown, { pattern, base }: { pattern: boolean, base?: unknown }): boolean {
  if (value === undefined || value === null || value === '') return true
  if (typeof value !== 'string') return false
  if (value.includes('..') || value.startsWith('~')) return false
  if (pattern && value.includes('{')) return false
  let root: string
  try {
    root = realpathSync(cwd)
  } catch {
    return false
  }
  if (isAbsolute(value) && !inside(cwd, value) && !inside(root, value)) return false
  // A pattern is read from the tool's own `path` when it has one (checked separately).
  const from = pattern && typeof base === 'string' && base !== '' ? resolve(cwd, base) : cwd
  try {
    return inside(root, realpathOfLongestPrefix(resolve(from, pattern ? fixedStart(value) : value)))
  } catch {
    return false
  }
}

function ipv4Denied(address: string): boolean {
  const [a, b] = address.split('.').map(Number) as [number, number]
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/** `::ffff:a.b.c.d` or `::ffff:xxxx:yyyy` as dotted IPv4, else undefined. */
function mappedIpv4(host: string): string | undefined {
  const mapped = /^::ffff:(.+)$/i.exec(host)?.[1]
  if (mapped === undefined) return undefined
  if (isIP(mapped) === 4) return mapped
  const parts = mapped.split(':')
  if (parts.length !== 2 || !parts.every(p => /^[0-9a-f]{1,4}$/i.test(p))) return undefined
  const [high, low] = parts.map(p => Number.parseInt(p, 16)) as [number, number]
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

/**
 * Whether `WebFetch` must not reach the URL's host: localhost names, `.local`/`.internal`,
 * and loopback, private, link-local or unspecified addresses. The host is WHATWG's
 * `new URL().hostname`, which normalises shorthand, decimal, hex and octal IPv4. A URL that
 * does not parse is denied. (A public name resolving to a private address is not caught.)
 */
export function hostDenied(url: unknown): boolean {
  if (typeof url !== 'string') return true
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return true
  }
  host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  const ipv4 = mappedIpv4(host)
  if (ipv4 !== undefined) host = ipv4
  if (host === '' || host === 'localhost' || host.endsWith('.localhost') || host === 'localhost.localdomain'
    || host.endsWith('.local') || host.endsWith('.internal')) {
    return true
  }
  if (isIP(host) === 4) return ipv4Denied(host)
  if (isIP(host) === 6) return host === '::1' || host === '::' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host)
  return false
}

const deny = (reason: string): ToolDecision => ({ allow: false, reason })
const ALLOW: ToolDecision = { allow: true }

const DENY_EDIT = 'Only files inside the working copy can be changed'
const DENY_CHANGE = 'This session can\'t change files or run commands'
const DENY_UNSANDBOXED = 'Commands run only inside the sandbox, which is off'
const DENY_SANDBOX_OFF = 'Commands run only inside the sandbox; it can\'t be turned off'
const DENY_BACKGROUND = 'Commands run in the foreground only; nothing keeps running between them'

/**
 * The runner's guard over `cwd`: `Read`/`Grep`/`Glob` paths and `WebFetch` hosts. A coding run
 * (M6 S3) also has `edits`: `Edit` and `Write` only inside `cwd` (the SDK's sandbox wraps Bash,
 * not them), and `Bash` only while `sandboxed`. Every other session changes nothing and runs nothing.
 */
export function toolGuard(cwd: string, coding: { edits: boolean, sandboxed: boolean } = { edits: false, sandboxed: false }) {
  return async (tool: string, input: unknown): Promise<ToolDecision> => {
    const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
    switch (tool) {
      case 'Edit':
      case 'Write':
        if (!coding.edits) return deny(DENY_CHANGE)
        return typeof args.file_path === 'string' && pathInside(cwd, args.file_path, { pattern: false }) ? ALLOW : deny(DENY_EDIT)
      case 'Bash':
        if (!coding.edits) return deny(DENY_CHANGE)
        // Never unsandboxed, even when asked (the SDK refuses it too: allowUnsandboxedCommands: false).
        if (!coding.sandboxed) return deny(DENY_UNSANDBOXED)
        if (args.dangerouslyDisableSandbox) return deny(DENY_SANDBOX_OFF)
        // Nothing keeps running between tool calls, where it could swap a path this guard has
        // just checked for a symlink before Edit or Write uses it.
        return args.run_in_background ? deny(DENY_BACKGROUND) : ALLOW
      case 'NotebookEdit':
        return deny(DENY_CHANGE)
      case 'Read':
        return pathInside(cwd, args.file_path, { pattern: false }) ? ALLOW : deny(DENY_PATH)
      case 'Grep':
        return pathInside(cwd, args.path, { pattern: false }) && pathInside(cwd, args.glob, { pattern: true, base: args.path }) ? ALLOW : deny(DENY_PATH)
      case 'Glob':
        return pathInside(cwd, args.path, { pattern: false }) && pathInside(cwd, args.pattern, { pattern: true, base: args.path }) ? ALLOW : deny(DENY_PATH)
      case 'WebFetch':
        return hostDenied(args.url) ? deny(DENY_HOST) : ALLOW
      default:
        return ALLOW
    }
  }
}
