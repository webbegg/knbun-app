/** Sent with every API request from a tab, so the server can tag the changes it makes. */
export const CLIENT_ID_HEADER = 'x-knbun-client'

const CLIENT_ID = /^[\w-]{8,64}$/

/**
 * Published when a user's memberships in a workspace change: they left it, or joined
 * or left one of its teams. Their open live-update streams for that workspace listen
 * on it and close; the browser reconnects and subscribes to what it may see now (or
 * gets 404 once they're out of the workspace).
 */
export const membershipTopic = (workspaceId: string, userId: string) => `membership:${workspaceId}:${userId}`

export function isClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID.test(value)
}
