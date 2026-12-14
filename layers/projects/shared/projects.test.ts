import { describe, expect, it } from 'vitest'
import { Option, Schema } from 'effect'
import { CreateProjectPayload, isOnProject, isProjectName, issuesProgress, progressRatio, UpdateProjectPayload } from './projects'

describe('repoUrl (UpdateProjectPayload)', () => {
  const decode = (repoUrl: unknown) => Schema.decodeUnknownOption(UpdateProjectPayload)({ repoUrl })

  it('accepts https, ssh and scp-style git URLs, and null to clear it', () => {
    for (const url of [
      'https://github.com/webbegg/knbun-app',
      'https://github.com/webbegg/knbun-app.git',
      'ssh://git@github.com/webbegg/knbun-app.git',
      'ssh://github.com:2222/webbegg/knbun-app',
      'ssh://git@github.com:1/a/b',
      'ssh://git@github.com:65535/a/b',
      'git@github.com:webbegg/knbun-app.git'
    ]) {
      expect(decode(url)).toEqual(Option.some({ repoUrl: url }))
    }
    expect(decode(null)).toEqual(Option.some({ repoUrl: null }))
  })

  it('refuses credentials, option-like hosts and paths, other schemes, queries, spaces and long URLs', () => {
    for (const url of [
      'https://user:token@github.com/a/b',
      'ssh://-oProxyCommand=x/a',
      'git@-x:a/b',
      'git@github.com:-a/b',
      'http://github.com/a/b',
      'file:///tmp/repo',
      'https://github.com/a/b?x=1',
      'https://github.com/a/b#main',
      'https://github.com/a b',
      'https://github.com/a/b\n',
      'https://github.com/',
      'ssh://git@github.com:0/a/b',
      'ssh://git@github.com:65536/a/b',
      'ssh://git@github.com:99999/a/b',
      'ssh://git@github.com:022/a/b',
      `https://github.com/${'a'.repeat(482)}`
    ]) {
      expect(decode(url), url).toEqual(Option.none())
    }
    expect(`https://github.com/${'a'.repeat(482)}`).toHaveLength(501)
  })
})

describe('isOnProject', () => {
  it('counts its members and its lead', () => {
    const project = { leadId: 'ana', memberIds: ['mia', 'max'] }
    expect(isOnProject(project, 'mia')).toBe(true)
    expect(isOnProject(project, 'ana')).toBe(true)
    expect(isOnProject(project, 'eve')).toBe(false)
    expect(isOnProject({ leadId: null, memberIds: [] }, '')).toBe(false)
  })
})

describe('issuesProgress', () => {
  it('counts completed issues out of all but the canceled', () => {
    const stateType = new Map([['todo', 'unstarted'], ['done', 'completed'], ['nope', 'canceled']])
    const issues = ['todo', 'done', 'done', 'nope'].map(stateId => ({ stateId }))

    expect(issuesProgress(issues, stateType)).toEqual({ completed: 2, total: 3 })
    expect(issuesProgress([], stateType)).toEqual({ completed: 0, total: 0 })
  })
})

describe('progressRatio', () => {
  it('is the completed share, 0 with nothing to do', () => {
    expect(progressRatio({ completed: 1, total: 4 })).toBe(0.25)
    expect(progressRatio({ completed: 0, total: 0 })).toBe(0)
  })
})

describe('CreateProjectPayload', () => {
  const decode = Schema.decodeUnknownSync(CreateProjectPayload)
  const accepts = (input: unknown) => Option.isSome(Schema.decodeUnknownOption(CreateProjectPayload)(input))

  it('starts planned, and takes only real calendar days', () => {
    expect(decode({ name: ' Launch ' })).toEqual({ name: 'Launch', status: 'planned' })
    expect(accepts({ name: 'X', targetDate: '2028-02-29' })).toBe(true)
    expect(accepts({ name: 'X', targetDate: '2027-02-29' })).toBe(false)
    expect(accepts({ name: 'X', targetDate: '2027-02-30' })).toBe(false)
    expect(accepts({ name: 'X', targetDate: '2027-13-45' })).toBe(false)
    expect(accepts({ name: 'X', targetDate: '31/03/2027' })).toBe(false)
  })
})

describe('isProjectName', () => {
  it('accepts 1 to 80 characters once trimmed', () => {
    expect(isProjectName(' Launch ')).toBe(true)
    expect(isProjectName(`  ${'x'.repeat(80)}  `)).toBe(true)
    expect(isProjectName('   ')).toBe(false)
    expect(isProjectName('x'.repeat(81))).toBe(false)
  })
})
