// Coding layer (M6): coding sessions on the server. An owner or admin starts one on a Ready
// issue; knbun's agent changes the project's code in its own sandboxed working copy, and a
// person reviews the diff before knbun opens a draft PR. Sits on agents, issues, projects and
// readiness; agents reaches it only through the `CodingWorkspace` port it defines.
export default defineNuxtConfig({})
