import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { CreateLabelPayload, LabelSummaries, LabelSummary, UpdateLabelPayload } from './labels'

const workspace = { slug: Schema.String }
const label = { slug: Schema.String, labelId: Schema.String }

/**
 * A workspace's labels. Non-members get 404, as for something missing. Every endpoint needs
 * a session, checked first: `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class LabelsApi extends HttpApiGroup.make('labels').add(
  HttpApiEndpoint.get('list', '/api/workspaces/:slug/labels', { params: workspace, success: LabelSummaries }),
  HttpApiEndpoint.post('create', '/api/workspaces/:slug/labels', {
    params: workspace,
    payload: CreateLabelPayload,
    success: LabelSummary.pipe(HttpApiSchema.status(201))
  }),
  HttpApiEndpoint.patch('update', '/api/workspaces/:slug/labels/:labelId', { params: label, payload: UpdateLabelPayload, success: LabelSummary }),
  /** Also takes it off every issue. */
  HttpApiEndpoint.delete('delete', '/api/workspaces/:slug/labels/:labelId', { params: label, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
