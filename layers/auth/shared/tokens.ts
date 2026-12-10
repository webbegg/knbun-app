/** An API token as people see it: never the secret or its hash. */
export interface TokenSummary {
  id: string
  userId: string
  name: string
  /** The first characters of the secret, so people can tell tokens apart. */
  prefix: string
  createdAt: number
  lastUsedAt: number | null
}
