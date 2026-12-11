import type { NavigationMenuItem } from '@nuxt/ui'

/** A workspace-wide sidebar link another layer adds, e.g. Projects. Lower `order` comes first. */
export interface SidebarLink {
  id: string
  label: string
  icon: string
  /** Path under the workspace, e.g. "projects" for /:workspace/projects. */
  path: string
  order: number
}

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
const links = shallowReactive(new Map<string, SidebarLink>())

/** Adds a link under Home in every workspace's sidebar. Call from a plugin. */
export function registerSidebarLink(link: SidebarLink) {
  links.set(link.id, link)
}

/** Home, then the links other layers added, for the workspace `slug`. */
export function useSidebarLinks(slug: MaybeRefOrGetter<string>) {
  return computed<NavigationMenuItem[]>(() => [
    { label: 'Home', icon: 'i-lucide-house', to: `/${toValue(slug)}`, exact: true },
    ...[...links.values()]
      .sort((a, b) => a.order - b.order)
      .map(link => ({ label: link.label, icon: link.icon, to: `/${toValue(slug)}/${link.path}` }))
  ])
}
