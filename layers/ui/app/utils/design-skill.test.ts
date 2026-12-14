import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Keeps the design skill (.agents/skills/knbun-design) honest about the code it describes.
const root = process.cwd()
const skill = join(root, '.agents/skills/knbun-design')
const read = (path: string) => readFileSync(path, 'utf8')

const indexedFiles = (skillMd: string) =>
  [...skillMd.matchAll(/^- `([^`]+\.md)`/gm)].map(match => match[1]!)

const sourcePaths = (spec: string) => {
  const line = spec.split('\n').find(l => l.startsWith('Source:'))
  return line ? line.slice('Source:'.length).split(',').map(p => p.trim()).filter(Boolean) : undefined
}

const customProperties = (css: string) =>
  [...new Set([...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]!))]

describe('design skill', () => {
  it('indexes only files that exist', () => {
    const files = indexedFiles(read(join(skill, 'SKILL.md')))
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      expect(existsSync(join(skill, file)), file).toBe(true)
    }
  })

  it('names existing sources in every component spec', () => {
    const specs = readdirSync(join(skill, 'components')).filter(f => f.endsWith('.md'))
    expect(specs.length).toBeGreaterThan(0)
    for (const spec of specs) {
      const paths = sourcePaths(read(join(skill, 'components', spec)))
      expect(paths?.length, `${spec} has no Source: line`).toBeGreaterThan(0)
      for (const path of paths!) {
        expect(existsSync(join(root, path)), `${spec}: ${path}`).toBe(true)
      }
    }
  })

  it('describes every custom property in main.css', () => {
    const properties = customProperties(read(join(root, 'layers/ui/app/assets/css/main.css')))
    const tokens = read(join(skill, 'tokens.md'))
    expect(properties.length).toBeGreaterThan(0)
    expect(properties.filter(property => !tokens.includes(`\`${property}\``))).toEqual([])
  })
})

describe('motion tokens', () => {
  const css = read(join(root, 'layers/ui/app/assets/css/main.css'))
  const durations = ['--kn-dur-quick', '--kn-dur-surface', '--kn-dur-fade']

  it('declares the three durations', () => {
    for (const token of durations) {
      expect(css).toMatch(new RegExp(`${token}:\\s*\\d+ms;`))
    }
  })

  it('sets every duration to 0ms when motion is reduced', () => {
    const start = css.indexOf('@media (prefers-reduced-motion: reduce)')
    expect(start).toBeGreaterThan(-1)
    const block = css.slice(start, css.indexOf('}\n', css.indexOf('}', start) + 1))
    for (const token of durations) {
      expect(block).toContain(`${token}: 0ms;`)
    }
  })
})

describe('skill parsing helpers', () => {
  it('reads index entries, sources and custom properties', () => {
    expect(indexedFiles('- `a.md`: x\n- `components/b.md`: y\nnot - `c.md`')).toEqual(['a.md', 'components/b.md'])
    expect(sourcePaths('# X\n\nSource: a.vue, b/c.ts\n')).toEqual(['a.vue', 'b/c.ts'])
    expect(sourcePaths('# X')).toBeUndefined()
    expect(customProperties(':root { --a: 1; /* --b: 2 */ --c: var(--a); }')).toEqual(['--a', '--c'])
  })
})
