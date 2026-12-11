import { createIssueRepository } from '#layers/issues/server/infrastructure/issue-repository'
import { purgeDeletedIssues } from '#layers/issues/server/usecases/issues'

const HOUR = 3_600_000

/**
 * Empties the trash of issues deleted more than TRASH_DAYS ago: once at boot, then hourly.
 * In-process like the event bus; a failed run is logged and retried on the next tick.
 */
export default defineNitroPlugin((nitro) => {
  async function purge() {
    try {
      await ensureDbReady()
      const purged = await purgeDeletedIssues(createIssueRepository(useDb()))
      if (purged > 0) {
        console.info(`[knbun] purged ${purged} issue(s) from the trash`)
      }
    } catch (error) {
      console.error('[knbun] purging the trash failed', error)
    }
  }

  void purge()
  const timer = setInterval(purge, HOUR)
  timer.unref?.()
  nitro.hooks.hook('close', () => clearInterval(timer))
})
