/** The shell of the workspace in the current URL (/:workspace/...). Shares the cached query. */
export function useCurrentWorkspace() {
  const route = useRoute()
  const slug = computed(() => String(route.params.workspace ?? ''))
  const query = useWorkspaceShellQuery(slug)
  return { slug, ...query }
}
