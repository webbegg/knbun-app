import { beforeAll, describe, expect, it } from 'vitest'
import { LOAD_TIMEOUT_MS, lintAs, warmUp } from './lint'

beforeAll(() => warmUp(), LOAD_TIMEOUT_MS)

const RULE = 'knbun-design/no-raw-design-values'
const TOKEN = 'Use a token from layers/ui/app/assets/css/main.css'
const MOTION = 'Use duration-(--kn-dur-quick|surface|fade) and ease-snappy'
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
    expect(await reported(TS, 'export const a = { label: \'Commit #cafe\', title: \'Issue #123\', text: \'Fixed #bad\' }\n')).toEqual([])
    expect(await reported(TS, 'export const a = { label: \'Note: see #123\', title: \'Status: Fixed #bad\', text: \'Closes (#cafe)\' }\n')).toEqual([])
    expect(await reported(TS, 'export const c = \'border: 1px solid #fff\'\n')).toEqual([TOKEN])
    expect(await reported(TS, 'export const c = \'linear-gradient(#fff, #000)\'\n')).toEqual([TOKEN])
    expect(await reported(TS, 'export const c = \'color: red; background: #000\'\n')).toEqual([TOKEN])
  })

  it('reports motion off the tokens', async () => {
    expect(await reported(VUE, vue('  <div class="transition-colors duration-(--kn-dur-quick) ease-snappy hover:bg-muted" />'))).toEqual([])
    expect(await reported(VUE, vue('  <Transition enter-active-class="transition duration-(--kn-dur-surface) ease-snappy" />'))).toEqual([])
    expect(await reported(VUE, vue('  <div class="transition-colors" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="transition-colors duration-(--kn-dur-quick)" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="transition-opacity duration-(--kn-dur-quick) ease-in-out" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="duration-100" />'))).toEqual([MOTION])
    expect(await reported(TS, 'export const c = \'duration-[250ms] ease-[cubic-bezier(0,0,1,1)]\'\n')).toEqual([MOTION])
    expect(await reported(TS, 'export const c = \'ease-linear\'\n')).toEqual([MOTION])
    expect(await reported(TS, 'export const c = { label: \'A smooth transition\' }\n')).toEqual([])
    expect(await reported(VUE, vue('  <UButton description="smooth transition" />'))).toEqual([])
    expect(await reported(TS, 'export const f = (el: HTMLElement) => el.style.setProperty(\'transition\', \'none\')\n')).toEqual([])
    expect(await reported(VUE, vue('  <div class="transition-colors duration-100! ease-snappy" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="!duration-500" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="transition duration-(--kn-dur-slow) ease-snappy" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="[&:hover]:duration-200" />'))).toEqual([MOTION])
    expect(await reported(VUE, vue('  <div class="w-[12.5rem] py-2.5 transition-colors" />'))).toEqual([MOTION])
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
