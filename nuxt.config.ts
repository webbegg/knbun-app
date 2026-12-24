// https://nuxt.com/docs/api/configuration/nuxt-config
//
// The root app only composes layers. Each folder in layers/ is auto-registered:
//   core      the Effect app: HttpApi edge and error contract, database and migrations,
//             event bus and live updates, mail; the SPA's typed API client
//   ui        design tokens, theme, command palette and shortcuts
//   auth      accounts and sessions
//   workspace workspaces, teams, workflow states and the app shell
//   issues    issues, property pickers, the team list and issue page
//   agents    agent members with API tokens (and the MCP server they use)
//   members   invites, the members page, roles and removal
//   teams     creating teams and choosing who's in them
//   labels    the labels settings page (issues show and set labels)
//   projects  the projects list and project pages (issues show and set their project)
//   boards    Milanote-style canvas boards of a workspace or project (cards, ops API, trash purge)
// Dependency direction: core <- ui <- auth <- workspace <- issues <- agents;
// members, teams, labels and projects sit on workspace (teams, labels and projects also on issues);
// agents also uses projects, for the MCP project tools; boards sit on workspace and projects, as docs do.
// See docs/research/linear-ux-architecture.md §5.
// A new layer folder is only picked up when the dev server restarts.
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

  vite: {
    // The SPA imports Effect Schema from layers' shared/ code and the API client
    // (core/app/utils/api-client.ts); pre-bundle them so the dev server does not find
    // them at runtime and reload the page.
    optimizeDeps: { include: ['effect', 'effect/http', 'effect/http-api'] }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  }
})
