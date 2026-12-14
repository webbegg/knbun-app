// Word-level difference between a document's current and proposed text (M4 S8, D18).

/** Over this many words on either side the diff is not computed ("Too long to compare here"). */
export const WORD_DIFF_MAX_WORDS = 3000

export type DiffSegment = { type: 'equal' | 'removed' | 'added', text: string }
export type WordDiff = { tooLong: true } | { tooLong: false, segments: DiffSegment[] }

interface Token { word: string, text: string }

/** Words with the whitespace that follows them (a single space when the text ends right after the word). */
function tokenize(text: string): Token[] {
  return Array.from(text.matchAll(/(\S+)(\s*)/g), ([, word = '', space = '']) => ({ word, text: word + (space || ' ') }))
}

/**
 * Compares words, not spacing. Equal and added words keep the proposed text's spacing, removed words
 * the current text's. Neighbouring words of one kind are merged into a segment, and a replacement
 * reads as removed then added.
 */
export function wordDiff(current: string, proposed: string): WordDiff {
  const a = tokenize(current)
  const b = tokenize(proposed)
  if (a.length > WORD_DIFF_MAX_WORDS || b.length > WORD_DIFF_MAX_WORDS) return { tooLong: true }

  // Trim the words both sides share at the start and end; the table only covers the middle.
  let start = 0
  while (start < a.length && start < b.length && a[start]!.word === b[start]!.word) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1]!.word === b[endB - 1]!.word) {
    endA--
    endB--
  }

  const n = endA - start
  const m = endB - start
  // lcs[i][j]: longest common run of a[start + i ..] and b[start + j ..], in one flat table.
  const width = m + 1
  const lcs = new Uint16Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[start + i]!.word === b[start + j]!.word
        ? lcs[(i + 1) * width + j + 1]! + 1
        : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!)
    }
  }

  const raw: DiffSegment[] = []
  const push = (type: DiffSegment['type'], text: string) => {
    const last = raw[raw.length - 1]
    if (last?.type === type) last.text += text
    else raw.push({ type, text })
  }
  for (let k = 0; k < start; k++) push('equal', b[k]!.text)
  let i = 0
  let j = 0
  // Removals come before additions at a change, so a replacement reads removed then added.
  const removed: Token[] = []
  const added: Token[] = []
  const flush = () => {
    if (removed.length) push('removed', removed.map(t => t.text).join(''))
    if (added.length) push('added', added.map(t => t.text).join(''))
    removed.length = 0
    added.length = 0
  }
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i]!.word === b[start + j]!.word) {
      flush()
      push('equal', b[start + j]!.text)
      i++
      j++
    } else if (j < m && (i === n || lcs[i * width + j + 1]! >= lcs[(i + 1) * width + j]!)) {
      added.push(b[start + j]!)
      j++
    } else {
      removed.push(a[start + i]!)
      i++
    }
  }
  flush()
  for (let k = endB; k < b.length; k++) push('equal', b[k]!.text)

  const last = raw[raw.length - 1]
  if (last) last.text = last.text.trimEnd()
  return { tooLong: false, segments: raw.filter(s => s.text !== '') }
}
