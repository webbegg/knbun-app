import { describe, expect, it } from 'vitest'
import { lintAs } from './lint'

const RULE = 'knbun-design/no-raw-design-values'
const TOKEN = 'Use a token from layers/ui/app/assets/css/main.css'
const VUE = 'layers/x/app/components/A.vue'
const TS = 'layers/x/app/utils/a.ts'

const vue = (template: string, script = '') =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`

const reported = async (filePath: string, code: string) =>
  (await lintAs(filePath, code, RULE)).map(message => message.message)

describe('knbun-design/no-raw-design-values', { timeout: 30_000 }, () => {
  it('reports hex colours in a template attribute, a .vue script and a .ts file', async () => {
    expect(await reported(VUE, vue('  <rect fill="#f2994a" />'))).toEqual([TOKEN])
    expect(await reported(VUE, vue('  <div />', 'const c = \'#fff\''))).toEqual([TOKEN])
    expect(await reported(TS, 'export const c = \'#95a2b3\'\n')).toEqual([TOKEN])
    expect(await reported(TS, 'export const c = `border-color: #12345678`\n')).toEqual([TOKEN])
  })

  it('reports arbitrary colour values but not sizes', async () => {
    expect(await reported(VUE, vue('  <div class="bg-[#fff] p-2" />'))).toEqual([TOKEN])
    expect(await reported(VUE, vue('  <div :class="[\'text-[lch(50%_0_0)]\']" />'))).toEqual([TOKEN])
    expect(await reported(TS, 'export const c = \'border-[rgb(0_0_0)]\'\n')).toEqual([TOKEN])
    expect(await reported(VUE, vue('  <div class="text-[13px] border-[2px]" />'))).toEqual([])
  })

  it('leaves tokens, anchors and words alone', async () => {
    expect(await reported(VUE, vue('  <div class="bg-canvas text-muted" />'))).toEqual([])
    expect(await reported(TS, 'export const a = [\'#main-content\', \'Issue #12\', \'#settings\']\n')).toEqual([])
  })

  it('skips test files', async () => {
    expect(await reported('layers/x/app/a.test.ts', 'export const c = \'#fff\'\n')).toEqual([])
  })

  it('honours waivers in scripts and before a multi-line start tag', async () => {
    expect(await reported(TS, '// design: same orange as the at-risk health\nexport const c = \'#fff\'\n')).toEqual([])
    const multiLine = vue([
      '  <svg>',
      '    <!-- design: urgent square, same orange as the at-risk health -->',
      '    <rect',
      '      width="14"',
      '      rx="3"',
      '      fill="#f2994a"',
      '    />',
      '    <rect fill="#000" />',
      '  </svg>'
    ].join('\n'))
    expect(await lintAs(VUE, multiLine, RULE)).toMatchObject([{ ruleId: RULE, line: 13 }])
  })
})
