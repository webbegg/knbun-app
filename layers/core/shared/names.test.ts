import { describe, expect, it } from 'vitest'
import { nameKey } from './names'

describe('nameKey', () => {
  it('ignores case in any script, not only ASCII', () => {
    expect(nameKey('Équipe')).toBe(nameKey('équipe'))
    expect(nameKey('ÄRGER')).toBe(nameKey('ärger'))
    expect(nameKey('ΟΔΟΣ')).toBe(nameKey('οδος'))
  })

  it('treats equivalent Unicode spellings as the same name', () => {
    // "é" precomposed vs "e" + combining accent, and fullwidth letters.
    expect(nameKey('café')).toBe(nameKey('café'))
    expect(nameKey('ＢＵＧ')).toBe(nameKey('bug'))
  })

  it('keeps accents, so different words stay different', () => {
    expect(nameKey('Equipe')).not.toBe(nameKey('Équipe'))
  })

  it('ignores surrounding spaces', () => {
    expect(nameKey('  Bug ')).toBe('bug')
  })
})
