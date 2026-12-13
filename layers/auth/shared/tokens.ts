import { Schema } from 'effect'

/** An API token as people see it: never the secret or its hash. */
export const TokenSummary = Schema.Struct({
  id: Schema.String,
  userId: Schema.String,
  name: Schema.String,
  /** The first characters of the secret, so people can tell tokens apart. */
  prefix: Schema.String,
  createdAt: Schema.Number,
  lastUsedAt: Schema.NullOr(Schema.Number)
})
export type TokenSummary = typeof TokenSummary.Type
