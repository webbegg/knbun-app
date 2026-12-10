/** Sent with every API request from a tab, so the server can tag the changes it makes. */
export const CLIENT_ID_HEADER = 'x-knbun-client'

const CLIENT_ID = /^[\w-]{8,64}$/

export function isClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID.test(value)
}
