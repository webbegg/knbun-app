/**
 * Keeps issue data live for whichever workspace the route is in. A plugin rather than
 * a component, so the shell (workspace layer) doesn't need to know about issues.
 */
export default defineNuxtPlugin({
  name: 'issues:live-updates',
  setup(nuxtApp) {
    nuxtApp.hook('app:mounted', () => {
      // Detached: lives as long as the app, not as long as any one page.
      effectScope(true).run(() => nuxtApp.runWithContext(() => {
        const route = useRoute()
        useIssueLiveUpdates(() => {
          const slug = route.params.workspace
          return typeof slug === 'string' && slug ? slug : undefined
        })
      }))
    })
  }
})
