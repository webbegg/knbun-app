import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseVocabulary } from './knbun-design.mjs'
import { LOAD_TIMEOUT_MS, lintAs, warmUp } from './lint'

const RULE = 'knbun-design/vocabulary'
const VUE = 'layers/x/app/components/A.vue'
const TS = 'layers/x/app/utils/a.ts'
const settings = { knbunVocabulary: [{ never: 'ticket', say: 'issue' }, { never: 'sign in', say: 'log in' }] }

beforeAll(() => warmUp(settings), LOAD_TIMEOUT_MS)

const vue = (template: string, script = '') =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`

const reported = async (filePath: string, code: string) =>
  (await lintAs(filePath, code, RULE, settings)).map(message => message.message)

const SAY_ISSUE = 'Say issue'

describe('knbun-design/vocabulary', { timeout: 30_000 }, () => {
  it('reports text nodes, wording attributes and wording properties', async () => {
    expect(await reported(VUE, vue('  <p>Create a Ticket</p>'))).toEqual([SAY_ISSUE])
    expect(await reported(VUE, vue('  <UButton title="New ticket" />'))).toEqual([SAY_ISSUE])
    expect(await reported(VUE, vue('  <UButton :label="busy ? \'Wait\' : \'New ticket\'" />'))).toEqual([SAY_ISSUE])
    expect(await reported(VUE, vue('  <UEmpty :actions="[{ label: \'New ticket\', icon: \'i-lucide-ticket\' }]" />'))).toEqual([SAY_ISSUE])
    expect(await reported(TS, 'export const c = { label: \'Open ticket\' }\n')).toEqual([SAY_ISSUE])
    expect(await reported(TS, 'export const c = { disabledReason: `No ticket focused` }\n')).toEqual([SAY_ISSUE])
    expect(await reported(TS, 'export const c = { description: \'You sign  in with it\' }\n'))
      .toEqual(['Say log in'])
  })

  it('leaves classes, icons, ids, routes, comments and other words alone', async () => {
    const template = [
      '  <!-- a ticket comment -->',
      '  <div class="ticket" />',
      '  <UIcon name="i-lucide-ticket" />',
      '  <NuxtLink to="/ticket" id="ticket">Issues</NuxtLink>',
      '  <p>Tickets and ticketing</p>'
    ].join('\n')
    expect(await reported(VUE, vue(template, '// ticket\nconst id = \'ticket\''))).toEqual([])
    expect(await reported(TS, 'export const c = { id: \'ticket\', to: \'/ticket\' }\n')).toEqual([])
  })

  it('checks agents app files like any other app file (backlog D5), and skips test files', async () => {
    expect(await reported('layers/agents/app/components/A.vue', vue('  <p>Ticket</p>'))).toEqual(['Say issue'])
    expect(await reported('layers/x/app/a.test.ts', 'export const c = { label: \'Ticket\' }\n')).toEqual([])
  })

  it('honours waivers in scripts and before a multi-line start tag', async () => {
    expect(await reported(TS, '// vocabulary: the support tool calls it that\nexport const c = { label: \'Ticket\' }\n')).toEqual([])
    const multiLine = vue([
      '  <!-- vocabulary: the support tool calls it that -->',
      '  <UButton',
      '    label="Ticket"',
      '    title="Open ticket"',
      '  />',
      '  <p>Ticket</p>'
    ].join('\n'))
    expect(await lintAs(VUE, multiLine, RULE, settings)).toMatchObject([{ ruleId: RULE, line: 11 }])
  })

  it('parses the table in vocabulary.md', () => {
    expect(parseVocabulary('| Never say | Say |\n| --- | --- |\n| ticket | issue |\n| sign in | log in |\n'))
      .toEqual([{ never: 'ticket', say: 'issue' }, { never: 'sign in', say: 'log in' }])
  })

  it('reads rows from the real vocabulary.md, and refuses a table it cannot read', () => {
    const rows = parseVocabulary(readFileSync('.agents/skills/knbun-design/vocabulary.md', 'utf8'))
    expect(rows).toEqual(expect.arrayContaining([{ never: 'ticket', say: 'issue' }, { never: 'sign in', say: 'log in' }]))
    expect(() => parseVocabulary('- ticket: issue\n')).toThrow(/no rows/)
  })
})
