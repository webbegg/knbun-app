import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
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
  /** The capturer, owners and admins. */
  HttpApiEndpoint.delete('delete', `${base}/:ideaId`, { params: idea, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
