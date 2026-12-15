/**
 * Where focus goes after removing the link at `removedAt` from `count` links: the link that took
 * its place, else the previous one, else "Add link".
 */
export function focusAfterRemove(count: number, removedAt: number): number | 'add' {
  const left = count - 1
  if (left === 0) return 'add'
  return Math.min(removedAt, left - 1)
}
