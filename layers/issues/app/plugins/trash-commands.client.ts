/** Puts "Recently deleted" in the command palette, wherever you are in a workspace. */
export default defineNuxtPlugin({
  name: 'issues:trash-commands',
  setup() {
    const route = useRoute()
    registerCommands('issues:trash-navigation', () => {
      const slug = route.params.workspace
      return {
        id: 'trash',
        label: 'Trash',
        order: 29,
        items: typeof slug === 'string' && slug
          ? [{ id: 'go-trash', label: 'Open recently deleted', icon: 'i-lucide-trash-2', to: `/${slug}/trash` }]
          : []
      }
    })
  }
})
