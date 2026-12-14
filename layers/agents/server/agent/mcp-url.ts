import { isIP } from 'node:net'

// How knbun reaches its own /mcp for a run (D15).

/** How long the reachability check waits. */
export const MCP_CHECK_TIMEOUT_MS = 2000

/**
 * `agent.mcpUrl` (NUXT_AGENT_MCP_URL) when set, else `http://localhost:<port>/mcp` with the
 * port read at run time from `PORT`, then `NITRO_PORT`, then 3000 (never baked in at build).
 */
export function resolveMcpUrl(configured: string, env: NodeJS.ProcessEnv = process.env): string {
  if (configured.trim() !== '') return configured.trim()
  return `http://localhost:${env.PORT || env.NITRO_PORT || '3000'}/mcp`
}

/** Whether the URL is http(s) on `localhost`, `127.0.0.0/8` or `[::1]`, so the run token stays on the machine. */
export function isLoopbackUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (parsed.username !== '' || parsed.password !== '') return false
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'))
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * Whether knbun answers at `url`: a tokenless POST gets knbun's 401 (its `www-authenticate`
 * realm) or, when the loopback address has used up its auth failures, knbun's 429 (the
 * JSON-RPC "Too many requests" error with a `retry-after`). Anything else fails, including
 * a refused connection or no answer within 2 s.
 */
export async function answersAsKnbun(url: string, fetchImpl: Fetch = fetch, timeoutMs = MCP_CHECK_TIMEOUT_MS): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
      body: '{}',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (response.status === 401) {
      return /realm="knbun"/.test(response.headers.get('www-authenticate') ?? '')
    }
    if (response.status === 429 && response.headers.has('retry-after')) {
      const body = await response.json().catch(() => null) as { jsonrpc?: unknown, error?: { message?: unknown } } | null
      return body?.jsonrpc === '2.0' && body.error?.message === 'Too many requests'
    }
    return false
  } catch {
    return false
  }
}

/**
 * The URL a run uses, checked: loopback, and answering as knbun. A pass is remembered for
 * the process; after a failure the next call checks again. Returns the URL, or why not.
 */
export function makeMcpUrlCheck(options: { configured: string, env?: NodeJS.ProcessEnv, fetch?: Fetch }) {
  let passed: string | undefined
  return async (): Promise<{ ok: true, url: string } | { ok: false, url: string, reason: string }> => {
    const url = resolveMcpUrl(options.configured, options.env)
    if (!isLoopbackUrl(url)) {
      return { ok: false, url, reason: `NUXT_AGENT_MCP_URL must be a loopback address (localhost, 127.x or [::1]); it is ${url}` }
    }
    if (passed === url) return { ok: true, url }
    if (await answersAsKnbun(url, options.fetch)) {
      passed = url
      return { ok: true, url }
    }
    return { ok: false, url, reason: `knbun can't reach its own MCP endpoint at ${url}; set NUXT_AGENT_MCP_URL to the address this server listens on` }
  }
}
