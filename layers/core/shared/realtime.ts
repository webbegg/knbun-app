/** Sent with every API request from a tab, so the server can tag the changes it makes. */
export const CLIENT_ID_HEADER = 'x-knbun-client'

const CLIENT_ID = /^[\w-]{8,64}$/

/**
 * Published when a user's membership of a workspace ends. Their open live-update
 * streams for that workspace listen on it and close, so nothing more reaches them.
 */
export const membershipTopic = (workspaceId: string, userId: string) => `membership:${workspaceId}:${userId}`

export function isClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID.test(value)
}
