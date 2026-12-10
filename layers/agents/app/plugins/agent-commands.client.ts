/**
 * Puts the agents page in the command palette. A plugin, so the shell (workspace
 * layer) doesn't need to know about agents.
 */
export default defineNuxtPlugin({
  name: 'agents:commands',
  setup() {
    const route = useRoute()
    registerCommands('agents:navigation', () => {
      const slug = route.params.workspace
      return {
        id: 'agents',
        label: 'Agents',
        order: 30,
        items: typeof slug === 'string' && slug
          ? [{ id: 'go-agents', label: 'Manage agents and API tokens', icon: 'i-lucide-bot', to: `/${slug}/settings/agents` }]
          : []
      }
    })
  }
})
