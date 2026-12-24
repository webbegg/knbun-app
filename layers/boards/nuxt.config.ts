import { fileURLToPath } from 'node:url'

// Boards layer: Milanote-style canvas boards of a workspace or project (cards, ops API,
// trash purge), ported from mosnote, with the canvas UI (list page, board page, cards).
export default defineNuxtConfig({
  // Layer-relative paths must be absolute: `~/` would resolve to the host project.
  css: [fileURLToPath(new URL('./app/assets/css/boards.css', import.meta.url))]
})
