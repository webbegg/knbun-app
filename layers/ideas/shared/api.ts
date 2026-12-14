import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { SessionMessagePayload } from '#layers/agents/shared/sessions'
import { CaptureIdeaPayload, IdeaDetail, IdeaStateSchema, IdeaSummaries } from './domain'

const base = '/api/workspaces/:slug/ideas'
const workspace = { slug: Schema.String }
const idea = { ...workspace, ideaId: Schema.String }

/**
 * A workspace's ideas (M4 S2). Any member captures and reads them; non-members get 404.
 * `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class IdeasApi extends HttpApiGroup.make('ideas').add(
  /** Newest first, archived included. `q` searches the title, the note and the references. */
  HttpApiEndpoint.get('list', base, {
    params: workspace,
    query: { state: Schema.optionalKey(IdeaStateSchema), q: Schema.optionalKey(Schema.String) },
    success: IdeaSummaries
  }),
  /** 201 with the new idea; a repeated `clientKey` answers 200 with the stored one. Over the hourly limit: 429 `CaptureLimit`. */
  HttpApiEndpoint.post('capture', base, { params: workspace, payload: CaptureIdeaPayload, success: IdeaDetail.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.get('get', `${base}/:ideaId`, { params: idea, success: IdeaDetail }),
  /** The capturer, owners and admins. Stops a running evaluation first. */
  HttpApiEndpoint.delete('delete', `${base}/:ideaId`, { params: idea, success: HttpApiSchema.NoContent }),
  /** "Evaluate now" (owners and admins): 409 unless the idea is `new`. The evaluation starts in the background. */
  HttpApiEndpoint.post('evaluate', `${base}/:ideaId/evaluate`, { params: idea, success: IdeaDetail }),
  /** "Evaluate again" (owners and admins): 409 unless the idea is `resolved` or `archived`; it is reopened and evaluated. */
  HttpApiEndpoint.post('reopen', `${base}/:ideaId/reopen`, { params: idea, success: IdeaDetail }),
  /** Answers the question an evaluation asked (owners and admins): 409 unless its session is awaiting input. */
  HttpApiEndpoint.post('answer', `${base}/:ideaId/answer`, { params: idea, payload: SessionMessagePayload, success: IdeaDetail })
).middleware(JsonBody).middleware(Authentication) {}
