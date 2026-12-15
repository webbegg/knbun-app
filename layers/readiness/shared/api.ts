import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { READINESS_FIELDS, READINESS_VERDICTS, ReadinessScores } from './readiness'
import { READINESS_STATES } from './domain'

/** An issue's readiness as people read it (M5 S3, S4). */
export const ReadinessView = Schema.Struct({
  state: Schema.Literals(READINESS_STATES),
  /** Null until a first score. */
  scores: Schema.NullOr(ReadinessScores),
  total: Schema.NullOr(Schema.Number),
  verdict: Schema.NullOr(Schema.Literals(READINESS_VERDICTS)),
  /** The fields holding it under the gate, acceptance and scope first; empty when ready or unscored. */
  holding: Schema.Array(Schema.Literals(READINESS_FIELDS)),
  /** Why the last check gave no score (the earlier scores, if any, are kept). */
  abstainReason: Schema.NullOr(Schema.String),
  scoredAt: Schema.NullOr(Schema.Number),
  /** A check is waiting since then. */
  requestedAt: Schema.NullOr(Schema.Number),
  /** The title or description changed since the scores were given. */
  outOfDate: Schema.Boolean
})
export type ReadinessView = typeof ReadinessView.Type

/** A team's scored issues' verdicts, by issue id, for the badge and the filter (M5 S4). */
export const TeamVerdicts = Schema.Record(Schema.String, Schema.Literals(READINESS_VERDICTS))
export type TeamVerdicts = typeof TeamVerdicts.Type

const issue = { slug: Schema.String, identifier: Schema.String }
const team = { slug: Schema.String, teamKey: Schema.String }

/**
 * Issues' readiness (M5). Anyone who can see the issue reads it and asks for a check; others
 * get 404. `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class ReadinessApi extends HttpApiGroup.make('readiness').add(
  /** The issue's readiness, or null when it was never scored. */
  HttpApiEndpoint.get('get', '/api/workspaces/:slug/issues/:identifier/readiness', { params: issue, success: Schema.NullOr(ReadinessView) }),
  /**
   * Asks for a check now, past the hourly limits (not past the daily budget). Answers at once
   * with the check pending; the score arrives as a live change. A busy agent leaves it pending
   * for the job; a reached budget or an unusable answer shows as the reason.
   */
  HttpApiEndpoint.post('check', '/api/workspaces/:slug/issues/:identifier/readiness', { params: issue, success: ReadinessView }),
  HttpApiEndpoint.get('team', '/api/workspaces/:slug/teams/:teamKey/readiness', { params: team, success: TeamVerdicts })
).middleware(JsonBody).middleware(Authentication) {}
