// Component defaults tuned for a dense, keyboard-first UI.
export default defineAppConfig({
  ui: {
    colors: {
      primary: 'indigo',
      neutral: 'zinc'
    },
    button: {
      defaultVariants: { size: 'sm' },
      // White label on the indigo accent in both themes.
      compoundVariants: [{ color: 'primary', variant: 'solid', class: 'text-white' }]
    },
    input: {
      defaultVariants: { size: 'md' }
    },
    kbd: {
      defaultVariants: { size: 'sm' }
    },
    dashboardGroup: {
      base: 'bg-sidebar'
    },
    dashboardSidebar: {
      slots: {
        root: 'bg-sidebar',
        body: 'gap-0.5 px-2',
        header: 'px-3',
        footer: 'px-2'
      },
      // The left-side variant adds `border-e` after the slots, so it must be removed here:
      // the inset panel's contrast is the only seam.
      variants: {
        side: {
          left: { root: 'border-e-0' }
        }
      }
    },
    dashboardPanel: {
      slots: {
        // The panel floats as an inset card over the sidebar background. Surface
        // contrast alone separates it from the sidebar: no border line along the seam.
        root: 'bg-default lg:my-2 lg:me-2 lg:min-h-0 lg:h-[calc(100svh-1rem)] lg:rounded-lg lg:overflow-hidden'
      }
    },
    dashboardNavbar: {
      slots: {
        root: 'h-11 px-4 sm:px-4',
        title: 'text-small font-medium'
      }
    },
    navigationMenu: {
      slots: {
        link: 'text-small py-1',
        linkLeadingIcon: 'size-4',
        childLink: 'text-small py-1',
        childLinkIcon: 'size-4'
      }
    }
  }
})
