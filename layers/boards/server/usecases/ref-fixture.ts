import type { Db } from '#layers/core/server/db/client'
import { teamMembers, teams, workflowStates } from '#layers/workspace/server/db/schema'
import { issues } from '#layers/issues/server/db/schema'
import { documents } from '#layers/docs/server/db/schema'
import { ideas } from '#layers/ideas/server/db/schema'

/** The items ref cards point at in the tests (phase 2 S1, S2, D16). */
export const REF = {
  /** ENG-1 "Fix login" (Todo), team ENG of Acme: ana and mia are in it, zed is not. */
  issue: 'issue-eng-1',
  /** ENG-2 "Old crash", in the trash. */
  trashedIssue: 'issue-eng-2',
  /** OPS-1 "Rotate keys", team OPS of Acme, which only zed is in. */
  otherTeamIssue: 'issue-ops-1',
  /** EVL-1, of Evil. */
  evilIssue: 'issue-evl-1',
  /** "Login spec" (spec) of Acme. */
  doc: 'doc-login-spec',
  evilDoc: 'doc-evil',
  /** "Passkeys" (new) of Acme. */
  idea: 'idea-passkeys',
  evilIdea: 'idea-evil'
} as const

/** Adds REF's teams, issues, documents and ideas to Acme (`acmeId`) and Evil (`evilId`); ana, mia, zed and eve must exist. */
export async function seedRefTargets(db: Db, acmeId: string, evilId: string) {
  await db.insert(teams).values([
    { id: 't-eng', workspaceId: acmeId, name: 'Engineering', key: 'ENG' },
    { id: 't-ops', workspaceId: acmeId, name: 'Ops', key: 'OPS' },
    { id: 't-evl', workspaceId: evilId, name: 'Evil', key: 'EVL' }
  ])
  await db.insert(teamMembers).values([
    { teamId: 't-eng', userId: 'ana' },
    { teamId: 't-eng', userId: 'mia' },
    { teamId: 't-ops', userId: 'zed' },
    { teamId: 't-evl', userId: 'eve' }
  ])
  await db.insert(workflowStates).values([
    { id: 's-eng', teamId: 't-eng', name: 'Todo', type: 'unstarted', color: '#999999', position: 0 },
    { id: 's-ops', teamId: 't-ops', name: 'Todo', type: 'unstarted', color: '#999999', position: 0 },
    { id: 's-evl', teamId: 't-evl', name: 'Todo', type: 'unstarted', color: '#999999', position: 0 }
  ])
  await db.insert(issues).values([
    { id: REF.issue, teamId: 't-eng', number: 1, title: 'Fix login', stateId: 's-eng', creatorId: 'ana' },
    { id: REF.trashedIssue, teamId: 't-eng', number: 2, title: 'Old crash', stateId: 's-eng', creatorId: 'ana', deletedAt: new Date(1) },
    { id: REF.otherTeamIssue, teamId: 't-ops', number: 1, title: 'Rotate keys', stateId: 's-ops', creatorId: 'zed' },
    { id: REF.evilIssue, teamId: 't-evl', number: 1, title: 'Fix login evilly', stateId: 's-evl', creatorId: 'eve' }
  ])
  await db.insert(documents).values([
    { id: REF.doc, workspaceId: acmeId, kind: 'spec', title: 'Login spec' },
    { id: REF.evilDoc, workspaceId: evilId, kind: 'spec', title: 'Login plot' }
  ])
  await db.insert(ideas).values([
    { id: REF.idea, workspaceId: acmeId, clientKey: 'k1', title: 'Passkeys for login', note: '' },
    { id: REF.evilIdea, workspaceId: evilId, clientKey: 'k2', title: 'Evil login idea', note: '' }
  ])
}
