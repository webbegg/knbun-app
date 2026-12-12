import type { Ref } from 'vue'
import type { WorkspaceShell } from '#layers/workspace/shared/types'

/** Contributes the workspace shell's commands to the palette and keyboard. */
export function useWorkspaceCommands(shell: Ref<WorkspaceShell | undefined>, sidebarCollapsed: Ref<boolean>) {
  const colorMode = useColorMode()
  const { logOut } = useWorkspaceSession()
  const { data: workspaces } = useWorkspacesQuery()

  registerCommands('workspace:navigation', () => {
    const slug = shell.value?.workspace.slug
    const teams = (shell.value?.teams ?? []).filter(team => !team.archived)
    return {
      id: 'navigation',
      label: 'Navigation',
      order: 10,
      items: slug
        ? [
            { id: 'go-home', label: 'Go to home', icon: 'i-lucide-house', shortcut: 'g-h', to: `/${slug}` },
            ...teams.map((team, index) => ({
              id: `go-team-${team.key}`,
              label: `Go to ${team.name} issues`,
              icon: 'i-lucide-layers',
              suffix: team.key,
              // Only the first team gets a sequence; more teams stay palette-only for now.
              shortcut: index === 0 ? 'g-e' : undefined,
              to: `/${slug}/team/${team.key}`
            })),
            { id: 'toggle-sidebar', label: 'Toggle sidebar', icon: 'i-lucide-panel-left', shortcut: '[', onSelect: () => { sidebarCollapsed.value = !sidebarCollapsed.value } }
          ]
        : []
    }
  })

  registerCommands('workspace:switch', () => ({
    id: 'workspaces',
    label: 'Workspaces',
    order: 20,
    items: [
      ...(workspaces.value ?? [])
        .filter(w => w.slug !== shell.value?.workspace.slug)
        .map(w => ({ id: `switch-${w.slug}`, label: `Switch to ${w.name}`, icon: 'i-lucide-arrow-right-left', to: `/${w.slug}` })),
      { id: 'create-workspace', label: 'Create workspace…', icon: 'i-lucide-plus', to: '/onboarding' }
    ]
  }))

  registerCommands('workspace:account', () => ({
    id: 'account',
    label: 'Account',
    order: 90,
    items: [
      {
        id: 'toggle-theme',
        label: colorMode.value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        icon: colorMode.value === 'dark' ? 'i-lucide-sun' : 'i-lucide-moon',
        onSelect: () => { colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark' }
      },
      { id: 'log-out', label: 'Log out', icon: 'i-lucide-log-out', shortcut: 'alt_shift_q', onSelect: logOut }
    ]
  }))
}
