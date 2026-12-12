import { describe, expect, it } from 'vitest'
import { Schema } from 'effect'
import { CreateLabelPayload, defaultLabelColor, isLabelName, LABEL_COLORS } from './labels'

describe('isLabelName', () => {
  it('accepts 1 to 40 characters once trimmed', () => {
    expect(isLabelName(' Bug ')).toBe(true)
    expect(isLabelName(`  ${'x'.repeat(40)}  `)).toBe(true)
    expect(isLabelName('')).toBe(false)
    expect(isLabelName('   ')).toBe(false)
    expect(isLabelName('x'.repeat(41))).toBe(false)
  })
})

describe('CreateLabelPayload', () => {
  it('refuses names over 40 characters with a message', () => {
    const decoded = Schema.decodeUnknownExit(CreateLabelPayload)({ name: 'x'.repeat(41), color: '#eb5757' })
    expect(String(decoded)).toContain('Use at most 40 characters')
  })
})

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
