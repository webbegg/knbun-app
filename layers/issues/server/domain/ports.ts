import { Context, Effect } from 'effect'
import type { WorkflowStateType } from '#layers/workspace/shared/domain'
import type { Effectful } from '#layers/core/server/db/port'
import type { UpdateIssueInput } from '../../shared/domain'
import type { IssueChange } from '../../shared/events'
import type { ActivityField, IssueActivity, IssueComment } from '../../shared/types'

/** An issue row without the team key; use-cases add the identifier. */
export interface IssueRecord {
  id: string
  teamId: string
  number: number
  title: string
  description: string
  stateId: string
  priority: number
  assigneeId: string | null
  parentId: string | null
  /** By label name. */
  labelIds: string[]
  projectId: string | null
  milestoneId: string | null
  creatorId: string
  createdAt: number
  updatedAt: number
  /** Epoch ms while the issue is in the trash, else null. */
  deletedAt: number | null
  deletedBy: string | null
}

export interface NewIssue {
  id: string
  teamId: string
  title: string
  description: string
  stateId: string
  priority: number
  assigneeId: string | null
  parentId: string | null
  labelIds: string[]
  projectId: string | null
  creatorId: string
}

export interface ActivityChange {
  field: ActivityField
  from: string | null
  to: string | null
}

/**
 * Issues in the trash are left out of lists, and a sub-issue whose parent is in the
 * trash reads as having no parent (the link comes back on restore).
 */
export interface IssueRepository {
  /** The team's issues that are not in the trash. */
  listByTeam(teamId: string): Promise<IssueRecord[]>
  /** The project's issues in these teams that are not in the trash. */
  listByProject(projectId: string, teamIds: string[]): Promise<IssueRecord[]>
  /** The trashed issues of these teams, most recently deleted first. */
  listDeleted(teamIds: string[]): Promise<IssueRecord[]>
  /** Every issue of the team with its stored parent, trashed ones too, for cycle checks. */
  listParentLinks(teamId: string): Promise<{ id: string, number: number, parentId: string | null, deleted: boolean }[]>
  /** Also finds trashed issues. */
  findByNumber(teamId: string, number: number): Promise<IssueRecord | undefined>
  /** Inserts with the next number of the team's counter, which never goes back. */
  create(input: NewIssue): Promise<IssueRecord>
  /** Moves it to the trash; undefined if it was already there. */
  trash(id: string, actorId: string): Promise<IssueRecord | undefined>
  /** Takes it out of the trash; undefined if it was not there. */
  restore(id: string): Promise<IssueRecord | undefined>
  /**
   * Deletes for good what went to the trash before `cutoff` (epoch ms), except in archived
   * teams (it can't be restored there). Returns how many.
   */
  purgeDeletedBefore(cutoff: number): Promise<number>
  /**
   * Applies the patch (`labelIds` replaces the whole set) and records the changes as
   * activity, atomically; undefined if missing or in the trash. A project that isn't the
   * workspace's, or a milestone that isn't the resulting project's, is stored as none.
   */
  update(id: string, patch: UpdateIssueInput, activity: { actorId: string, changes: ActivityChange[] }): Promise<IssueRecord | undefined>
  listActivity(issueId: string): Promise<IssueActivity[]>
}

/** Tells subscribers of a topic (`team:<id>`) that something changed. Fire-and-forget. */
export interface IssueEventPublisher {
  publish(topic: string, change: IssueChange): void
}

export interface CommentRepository {
  listByIssue(issueId: string): Promise<IssueComment[]>
  find(issueId: string, commentId: string): Promise<IssueComment | undefined>
  create(input: { id: string, issueId: string, authorId: string, body: string }): Promise<IssueComment>
  update(commentId: string, body: string): Promise<IssueComment | undefined>
  delete(commentId: string): Promise<void>
}

// The same ports for Effect use-cases. A database failure is a defect.
export class Issues extends Context.Service<Issues, Effectful<IssueRepository>>()('knbun/issues/Issues') {}

export class Comments extends Context.Service<Comments, Effectful<CommentRepository>>()('knbun/issues/Comments') {}

/**
 * Tells subscribers of a topic that an issue changed. Provided per request: the change is
 * tagged with the tab that made it, so that tab's own stream skips it.
 */
export class IssueEvents extends Context.Service<IssueEvents, {
  readonly publish: (topic: string, change: IssueChange) => Effect.Effect<void>
}>()('knbun/issues/IssueEvents') {}

/** What an issue hook is told: enough to find the issue again and to decide whether to act (M5 S3). */
export interface IssueHookEvent {
  issueId: string
  /** The workspace's slug, and who wrote: the hook's work reads the rest itself. */
  workspaceSlug: string
  actorId: string
  teamKey: string
  identifier: string
  /** The type of the issue's state after the write (`backlog`, `unstarted`, …). */
  stateType: WorkflowStateType
}

/**
 * What the issues layer tells others after a write (M5 S3), without importing them: the
 * readiness layer provides it; by default every hook does nothing. A hook forks its work: it
 * never blocks or fails the write that reported it (the use-case also guards against a hook
 * that fails).
 *
 * Contract for providers: the use-case starts the hook at once, so everything up to the hook's
 * first wait runs before the write answers. Do only cheap bookkeeping there (register, fork);
 * never compute or do I/O synchronously.
 */
export interface IssueHooksShape {
  /** An issue was created and the response is built. */
  readonly onCreated: (issue: IssueHookEvent) => Effect.Effect<void>
  /** An issue was updated; `textChanged` when its title or description did. */
  readonly onUpdated: (issue: IssueHookEvent, changed: { textChanged: boolean }) => Effect.Effect<void>
}

export class IssueHooks extends Context.Reference<IssueHooksShape>('knbun/issues/IssueHooks', {
  defaultValue: (): IssueHooksShape => ({ onCreated: () => Effect.void, onUpdated: () => Effect.void })
}) {}
