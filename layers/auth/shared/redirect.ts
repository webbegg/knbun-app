// Whitespace and control characters: URL parsers strip some of them, which can
// turn "/\t/evil.test" into the protocol-relative "//evil.test".
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\s\u0000-\u001F\u007F\\]/

/**
 * Returns the post-login target only if it is a same-origin path; otherwise "/".
 * Guards against open redirects through ?redirect=//evil.test and similar.
 */
export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || UNSAFE_CHARS.test(value)) {
    return '/'
  }
  return value
}
