import { serveBriefing } from '../../mcp/briefing-route'

// The briefing for a SessionStart hook (M2 S8): bearer tokens only. See `serveBriefing`.
export default defineEventHandler(event => serveBriefing(useAppRuntime(), toWebRequest(event), { ip: requestIp(event) }))
