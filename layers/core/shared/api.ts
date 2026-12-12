import { HttpApi } from 'effect/http-api'
import { SessionApi } from '#layers/auth/shared/session'
import { AuthApi } from '#layers/auth/shared/api'
import { WorkspacesApi } from '#layers/workspace/shared/api'
import { IssuesApi } from '#layers/issues/shared/api'
import { TeamsApi } from '#layers/teams/shared/api'
import { MembersApi } from '#layers/members/shared/api'
import { LabelsApi } from '#layers/labels/shared/api'
import { ProjectsApi } from '#layers/projects/shared/api'
import { AgentsApi } from '#layers/agents/shared/api'
import { finishApi } from './http'

/**
 * The knbun JSON API, served by the catch-all route `server/routes/api/[...].ts`. Each
 * domain adds its group (defined in its `shared/`) as it moves off the old Nitro routes,
 * which still answer their own paths until then.
 */
export const Api = finishApi(HttpApi.make('knbun').add(SessionApi).add(AuthApi).add(WorkspacesApi).add(IssuesApi).add(TeamsApi).add(MembersApi).add(LabelsApi).add(ProjectsApi).add(AgentsApi))
