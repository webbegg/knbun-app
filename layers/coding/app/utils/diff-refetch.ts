export const DIFF_REFETCH_MS = 5_000

/**
 * The diff's refetches as a session changes (M6 S6). The diff can list thousands of files and read
 * up to DIFF_FILES_MAX patches, so a run's activities refetch it at most once per interval (the
 * first at once, the last one's state never missed); a run's end refetches it at once.
 */
export function diffRefetcher(refetch: () => void, intervalMs = DIFF_REFETCH_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending = false
  const cool = () => {
    timer = setTimeout(() => {
      timer = null
      if (pending) {
        pending = false
        refetch()
        cool()
      }
    }, intervalMs)
  }
  const stop = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = false
  }
  return {
    activity() {
      if (timer !== null) {
        pending = true
        return
      }
      refetch()
      cool()
    },
    runEnded() {
      stop()
      refetch()
    },
    dispose: stop
  }
}
