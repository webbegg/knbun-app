import type { App } from '#layers/core/server/app'

let app: App | undefined

/** Set once by the `effect` startup plugin. */
export function setEffectApp(started: App): void {
  app = started
}

function started(): App {
  if (!app) {
    throw new Error('[knbun] the Effect app has not started (see server/plugins/effect.ts)')
  }
  return app
}

/** The HttpApi handler the catch-all route serves. */
export function useApiHandler() {
  return started().handle
}

/** The MCP handler the agents layer's `/mcp` route serves. */
export function useMcpHandler() {
  return started().mcp
}

/** The app runtime, for Nitro-side code that runs Effect programs (plugins, jobs). */
export function useAppRuntime() {
  return started().runtime
}
