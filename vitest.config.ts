import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const layer = (name: string) => fileURLToPath(new URL(`./layers/${name}`, import.meta.url))
// Vue comes in through Nuxt and is not hoisted; resolve the copy Nuxt uses (the boards canvas
// engine imports its reactivity). Only the bare `vue` import is aliased; without Nuxt, no alias.
const vueAlias = () => {
  try {
    const fromNuxt = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))
    const pkg = fromNuxt.resolve('vue/package.json')
    return [{ find: /^vue$/, replacement: `${dirname(pkg)}/index.mjs` }]
  } catch {
    return []
  }
}

// Domain and application code is framework-free, so it runs in plain Node.
// Mirror the `#layers/<name>` aliases Nuxt generates for local layers.
export default defineConfig({
  resolve: {
    alias: [...vueAlias(), ...Object.entries({
      '#layers/core': layer('core'),
      '#layers/ui': layer('ui'),
      '#layers/auth': layer('auth'),
      '#layers/workspace': layer('workspace'),
      '#layers/issues': layer('issues'),
      '#layers/teams': layer('teams'),
      '#layers/members': layer('members'),
      '#layers/labels': layer('labels'),
      '#layers/projects': layer('projects'),
      '#layers/agents': layer('agents'),
      '#layers/docs': layer('docs'),
      '#layers/boards': layer('boards'),
      '#layers/ideas': layer('ideas'),
      '#layers/readiness': layer('readiness'),
      '#layers/coding': layer('coding')
    }).map(([find, replacement]) => ({ find, replacement }))]
  },
  test: {
    environment: 'node',
    include: ['layers/**/*.test.ts'],
    // A stray `.only` fails in CI (GitHub Actions sets CI), and runs locally while debugging.
    // This is Vitest's default, stated so a change of default cannot drop the guard.
    allowOnly: !process.env.CI
  }
})
