import { HttpApi } from 'effect/http-api'
import { SessionApi } from '#layers/auth/shared/session'
import { AuthApi } from '#layers/auth/shared/api'
import { WorkspacesApi } from '#layers/workspace/shared/api'
import { IssuesApi } from '#layers/issues/shared/api'
import { TeamsApi } from '#layers/teams/shared/api'
import { MembersApi } from '#layers/members/shared/api'
import { LabelsApi } from '#layers/labels/shared/api'
import { ProjectsApi } from '#layers/projects/shared/api'
import { AgentSettingsApi, AgentsApi, SessionsApi } from '#layers/agents/shared/api'
import { DocsApi } from '#layers/docs/shared/api'
import { BoardsApi } from '#layers/boards/shared/api'
import { IdeasApi } from '#layers/ideas/shared/api'
import { ReadinessApi } from '#layers/readiness/shared/api'
import { CodingApi } from '#layers/coding/shared/api'
import { finishApi } from './http'

/**
 * The knbun JSON API, served by the catch-all route `server/routes/api/[...].ts` and called
 * by the SPA's client (`app/utils/api-client.ts`). Each domain defines its group in its
 * `shared/api.ts`.
 */
export const Api = finishApi(HttpApi.make('knbun').add(SessionApi).add(AuthApi).add(WorkspacesApi).add(IssuesApi).add(TeamsApi).add(MembersApi).add(LabelsApi).add(ProjectsApi).add(AgentsApi).add(DocsApi).add(SessionsApi).add(AgentSettingsApi).add(IdeasApi).add(ReadinessApi).add(CodingApi).add(BoardsApi))
