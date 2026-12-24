/**
 * Fractional ordering keys (used to order cards inside a column).
 * Keys are base-62 strings compared lexicographically; a key between any two keys always
 * exists, so inserting or moving one card never rewrites its siblings.
 * Algorithm: the fractional-part midpoint from rocicorp/fractional-indexing (CC0).
 */
import { ORDER_KEY_MAX } from './limits'

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const ZERO = DIGITS[0]!

const midpoint = (a: string, b: string | null): string => {
  if (b !== null && a >= b) {
    throw new Error(`order: ${a} >= ${b}`)
  }
  if (a.slice(-1) === ZERO || (b && b.slice(-1) === ZERO)) {
    throw new Error('order: trailing zero')
  }
  if (b) {
    let n = 0
    while ((a[n] || ZERO) === b[n]) {
      n++
    }
    if (n > 0) {
      return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
    }
  }
  const digitA = a ? DIGITS.indexOf(a[0]!) : 0
  const digitB = b !== null ? DIGITS.indexOf(b[0]!) : DIGITS.length
  if (digitB - digitA > 1) {
    return DIGITS[Math.round(0.5 * (digitA + digitB))]!
  }
  if (b && b.length > 1) {
    return b.slice(0, 1)
  }
  return DIGITS[digitA]! + midpoint(a.slice(1), null)
}

/** Whether `key` is an order key a client may send: 1 to ORDER_KEY_MAX base-62 digits, no trailing zero. */
export const isOrderKey = (key: string): boolean =>
  key.length > 0 && key.length <= ORDER_KEY_MAX && key.slice(-1) !== ZERO && [...key].every(c => DIGITS.includes(c))

/**
 * A key strictly between `before` and `after` (either may be null = open end). Never throws:
 * stored keys that break the rules (a trailing zero, `before` not below `after`) get a key
 * right after `before` instead, so one bad key cannot lock a column.
 */
export const keyBetween = (before: string | null, after: string | null): string => {
  try {
    return midpoint(before ?? '', after)
  } catch {
    return `${before ?? ''}V`
  }
}

/** Sort helper for anything with an `order` key. */
export const byOrder = <T extends { readonly order: string }>(a: T, b: T) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : 0

/** The key that places an item at `index` among `siblings` (already sorted, item excluded). */
export const keyAt = (siblings: ReadonlyArray<{ readonly order: string }>, index: number): string => {
  const i = Math.max(0, Math.min(index, siblings.length))
  return keyBetween(siblings[i - 1]?.order ?? null, siblings[i]?.order ?? null)
}
