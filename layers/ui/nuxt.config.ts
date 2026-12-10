import { fileURLToPath } from 'node:url'

// UI layer: design tokens, theme, and keyboard/command infrastructure. No business logic.
export default defineNuxtConfig({
  modules: ['@nuxt/ui'],

  // Layer-relative paths must be absolute: `~/` would resolve to the host project.
  css: [fileURLToPath(new URL('./app/assets/css/main.css', import.meta.url))],

  colorMode: {
    preference: 'dark',
    fallback: 'dark'
  },

  ui: {
    eslint: {
      rules: {
        'no-unknown-classes': 'error',
        'no-conflicting-classes': 'error',
        'no-palette-colors': 'error'
      }
    }
  },

  icon: {
    // Bundle icons used anywhere in the app, layers included, so none are fetched at runtime.
    clientBundle: {
      scan: {
        globInclude: ['app/**/*.{vue,ts}', 'layers/**/*.{vue,ts}']
      }
    },
    fallbackToApi: false
  }
})
