import { existsSync, realpathSync } from 'node:fs'
import { isIP } from 'node:net'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { ToolDecision } from './runtime'

// The runner's `PreToolUse` guard (S5). Hooks run for every tool call, pre-approved ones
// included, and a denial wins over `allowedTools` (proven live by S1(g) and (h)).

const DENY_PATH = 'Only files inside the project checkout can be read'
const DENY_HOST = 'Local and private network addresses can\'t be fetched'

const inside = (root: string, path: string) => path === root || path.startsWith(root + sep)

/** `path` with symlinks resolved on its longest existing prefix (the rest kept as written). */
function realpathOfLongestPrefix(path: string): string {
  let existing = path
  const rest: string[] = []
  while (!existsSync(existing)) {
    const parent = dirname(existing)
    if (parent === existing) break
    rest.unshift(existing.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
    existing = parent
  }
  return join(realpathSync(existing), ...rest)
}

/** A glob's fixed start: its path segments before the first one with a glob character. */
function fixedStart(pattern: string): string {
  const segments = pattern.split('/')
  const first = segments.findIndex(segment => /[*?[\]{}!]/.test(segment))
  return (first === -1 ? segments : segments.slice(0, first)).join('/') || (pattern.startsWith('/') ? '/' : '.')
}

/**
 * Whether a path argument stays inside `cwd`: relative or absolute-inside, no `..`, no
 * leading `~`, no `{` in a glob, and resolving inside `cwd` with symlinks followed (for a
 * pattern, its fixed start). An absent argument is fine (the tool defaults to `cwd`).
 */
export function pathInside(cwd: string, value: unknown, { pattern }: { pattern: boolean }): boolean {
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
  try {
    return inside(root, realpathOfLongestPrefix(resolve(cwd, pattern ? fixedStart(value) : value)))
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

/** The runner's guard over `cwd`: `Read`/`Grep`/`Glob` paths and `WebFetch` hosts. */
export function toolGuard(cwd: string) {
  return async (tool: string, input: unknown): Promise<ToolDecision> => {
    const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
    switch (tool) {
      case 'Read':
        return pathInside(cwd, args.file_path, { pattern: false }) ? ALLOW : deny(DENY_PATH)
      case 'Grep':
        return pathInside(cwd, args.path, { pattern: false }) && pathInside(cwd, args.glob, { pattern: true }) ? ALLOW : deny(DENY_PATH)
      case 'Glob':
        return pathInside(cwd, args.path, { pattern: false }) && pathInside(cwd, args.pattern, { pattern: true }) ? ALLOW : deny(DENY_PATH)
      case 'WebFetch':
        return hostDenied(args.url) ? deny(DENY_HOST) : ALLOW
      default:
        return ALLOW
    }
  }
}
