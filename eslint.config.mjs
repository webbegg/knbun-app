// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import knbunDesign from './layers/ui/eslint/knbun-design.mjs'

// knbun's design lint (.agents/skills/knbun-design). Test files hold data, not design or wording.
const appFiles = ['layers/*/app/**/*.{vue,ts}']

export default withNuxt(
  {
    files: appFiles,
    ignores: ['**/*.test.ts'],
    plugins: { 'knbun-design': knbunDesign },
    rules: { 'knbun-design/no-raw-design-values': 'error' }
  },
  {
    // layers/agents/app waits for the M3 app PR, which rewrites its wording.
    files: appFiles,
    ignores: ['**/*.test.ts', 'layers/agents/app/**'],
    plugins: { 'knbun-design': knbunDesign },
    rules: { 'knbun-design/vocabulary': 'error' }
  }
)
