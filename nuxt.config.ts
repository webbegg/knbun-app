// https://nuxt.com/docs/api/configuration/nuxt-config
//
// The root app only composes layers. Each folder in layers/ is auto-registered:
//   core      persistence, error contract, data cache
//   ui        design tokens, theme, command palette and shortcuts
//   auth      accounts and sessions
//   workspace workspaces, teams, workflow states and the app shell
// Dependency direction: core <- ui <- auth <- workspace. See docs/research/linear-ux-architecture.md §5.
export default defineNuxtConfig({
  modules: ['@nuxt/eslint'],

  ssr: false,

  devtools: {
    enabled: false
  },

  app: {
    head: {
      title: 'knbun',
      htmlAttrs: { lang: 'en' },
      link: [{ rel: 'icon', href: '/favicon.ico' }]
    }
  },

  compatibilityDate: '2026-06-30',

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  }
})
