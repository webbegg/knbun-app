import { serveApi } from '#layers/core/server/http/bridge'

// The Effect HttpApi. Nitro matches the file routes in server/api first, so each domain
// moves here by deleting its old route files in the same change that adds its group.
export default defineEventHandler(event => serveApi(event, useApiHandler()))
