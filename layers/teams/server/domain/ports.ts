import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { WorkflowStateTemplate } from '#layers/workspace/shared/domain'
import type { Team } from '#layers/workspace/shared/types'
import type { TeamSummary } from '../../shared/teams'

export interface NewTeam {
  workspaceId: string
  team: Team
  /** Joins the team as it is created. */
  creatorId: string
  states: readonly WorkflowStateTemplate[]
}

export interface TeamRepository {
  /** Every team in the workspace with its member ids, by name. */
  list(workspaceId: string): Promise<TeamSummary[]>
  findByKey(workspaceId: string, key: string): Promise<TeamSummary | undefined>
  /** The team, its creator's membership and its states, atomically. False if the key is taken. */
  create(input: NewTeam): Promise<boolean>
  /** Leaves an archived team as it is. */
  rename(teamId: string, name: string): Promise<void>
  /**
   * Archives the team unless it is the workspace's last one that isn't, in one statement.
   * 'already' if it was archived before.
   */
  archive(workspaceId: string, teamId: string, at: number): Promise<'archived' | 'already' | 'last'>
  /** False if it wasn't archived. */
  unarchive(teamId: string): Promise<boolean>
  /** Adds them if they are (still) in the workspace. Already in the team is fine. False if they aren't in the workspace. */
  addMember(workspaceId: string, teamId: string, userId: string): Promise<boolean>
  /**
   * Takes them off the team and unassigns their issues in it, recording `actorId` as
   * who did it, in one transaction. False if they weren't in the team.
   */
  removeMember(teamId: string, userId: string, actorId: string, at: number): Promise<boolean>
}

/** The same port for Effect use-cases. A database failure is a defect. */
export class Teams extends Context.Service<Teams, Effectful<TeamRepository>>()('knbun/teams/Teams') {}
