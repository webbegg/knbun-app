/**
 * Returns the post-login target only if it is a same-origin path; otherwise "/".
 * Guards against open redirects through ?redirect=//evil.test and similar.
 */
export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/'
  }
  return value
}
