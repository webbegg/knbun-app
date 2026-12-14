import type { NavigationMenuItem } from '@nuxt/ui'
import type { Ref } from 'vue'

/** A workspace-wide sidebar link another layer adds, e.g. Projects. Lower `order` comes first. */
export interface SidebarLink {
  id: string
  label: string
  icon: string
  /** Path under the workspace, e.g. "projects" for /:workspace/projects. */
  path: string
  order: number
  /**
   * A count to show on the link (hidden at 0). A composable: it is called once, in the
   * sidebar's setup, with the workspace slug.
   */
  useBadge?: (slug: Ref<string>) => Ref<number>
}

// Module scope is safe here: the app is client-only (ssr: false), one user per tab.
const links = shallowReactive(new Map<string, SidebarLink>())

/** Adds a link under Home in every workspace's sidebar. Call from a plugin. */
export function registerSidebarLink(link: SidebarLink) {
  links.set(link.id, link)
}

/** Home, then the links other layers added, for the workspace `slug`. Call from setup. */
export function useSidebarLinks(slug: MaybeRefOrGetter<string>) {
  const slugRef = computed(() => toValue(slug))
  // Plugins register links before any page renders, so every badge composable exists here.
  const badges = new Map([...links.values()].flatMap(link => link.useBadge ? [[link.id, link.useBadge(slugRef)] as const] : []))
  return computed<NavigationMenuItem[]>(() => [
    { label: 'Home', icon: 'i-lucide-house', to: `/${slugRef.value}`, exact: true },
    ...[...links.values()]
      .sort((a, b) => a.order - b.order)
      .map((link) => {
        const count = badges.get(link.id)?.value ?? 0
        return { label: link.label, icon: link.icon, to: `/${slugRef.value}/${link.path}`, ...count > 0 && { badge: { label: String(count), color: 'warning' as const, variant: 'soft' as const } } }
      })
  ])
}
