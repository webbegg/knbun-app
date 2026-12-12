import { describe, expect, it } from 'vitest'
import { defaultLabelColor, LABEL_COLORS } from './labels'

describe('defaultLabelColor', () => {
  it('picks one of the offered colors, the same one for the same name', () => {
    expect(LABEL_COLORS).toContain(defaultLabelColor('Frontend'))
    expect(defaultLabelColor('Frontend')).toBe(defaultLabelColor('Frontend'))
  })

  it('spreads different names over the colors', () => {
    const names = ['Bug', 'Feature', 'Design', 'Frontend', 'Backend', 'Docs', 'Infra', 'Mobile']
    expect(new Set(names.map(defaultLabelColor)).size).toBeGreaterThan(3)
  })
})
