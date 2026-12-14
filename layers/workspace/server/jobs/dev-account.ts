import { Cause, Clock, Effect } from 'effect'
import { Users } from '#layers/auth/server/domain/ports'
import { PasswordHasher } from '#layers/auth/server/session/hasher'
import { createWorkspace } from '../usecases/workspace'
import { Workspaces } from '../domain/ports'

/**
 * The account `pnpm dev` signs you in with. Dev only: the Nitro plugin runs this under
 * `import.meta.dev`, so a production build never creates it.
 */
export const DEV_ACCOUNT = {
  email: 'dev@knbun.local',
  password: 'knbun-dev',
  name: 'Dev',
  workspace: { name: 'Dev', slug: 'dev' }
} as const

/**
 * At dev startup: creates the dev account, verified, unless it exists, then gives it the
 * Dev workspace if it has no workspace. An existing account is left as it is (password
 * included). A failure is logged, and the server still starts. Under NODE_ENV=production
 * it does nothing, whoever calls it: a second guard behind the plugin's `import.meta.dev`.
 */
export const ensureDevAccount = Effect.gen(function* () {
  if (process.env.NODE_ENV === 'production') {
    return
  }
  const users = yield* Users
  const workspaces = yield* Workspaces
  let user = yield* users.findByEmail(DEV_ACCOUNT.email)
  if (!user) {
    const hasher = yield* PasswordHasher
    yield* users.create({
      id: crypto.randomUUID(),
      email: DEV_ACCOUNT.email,
      name: DEV_ACCOUNT.name,
      passwordHash: yield* hasher.hash(DEV_ACCOUNT.password),
      emailVerifiedAt: new Date(yield* Clock.currentTimeMillis)
    })
    user = yield* users.findByEmail(DEV_ACCOUNT.email)
    yield* Effect.sync(() => console.info(`[knbun] dev account: ${DEV_ACCOUNT.email} / ${DEV_ACCOUNT.password}`))
  }
  if (!user || (yield* workspaces.listForUser(user.id)).length > 0) {
    return
  }
  yield* createWorkspace(user.id, DEV_ACCOUNT.workspace).pipe(
    Effect.catchTag('Conflict', () => Effect.sync(() => console.warn(`[knbun] dev account: the /${DEV_ACCOUNT.workspace.slug} workspace URL is taken, so it has no workspace`)))
  )
}).pipe(
  Effect.catchCause(cause => Effect.sync(() => console.error('[knbun] creating the dev account failed', Cause.pretty(cause))))
)
