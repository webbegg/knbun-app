import { Schema, SchemaTransformation } from 'effect'

/** The address check zod's `z.email()` applied, kept so the same addresses are accepted. */
const EMAIL_PATTERN = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/

/** Trimmed and lowercased, then at most 254 characters and a well-formed address. Invites use it too, so the invited address matches the account. */
export const Email = Schema.Trim.pipe(
  Schema.decodeTo(Schema.String, SchemaTransformation.toLowerCase()),
  Schema.check(
    Schema.isMaxLength(254),
    Schema.isPattern(EMAIL_PATTERN, { message: 'Enter a valid email address' })
  )
)

const Password = (min: number, message: string) => Schema.String.check(
  Schema.isMinLength(min, { message }),
  Schema.isMaxLength(128)
)

export const SignupPayload = Schema.Struct({
  email: Email,
  name: Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter your name' }), Schema.isMaxLength(80)),
  password: Password(8, 'Use at least 8 characters')
})

export const LoginPayload = Schema.Struct({
  email: Email,
  password: Password(1, 'Enter your password')
})

export const ChangeEmailPayload = Schema.Struct({
  email: Email,
  password: Password(1, 'Enter your password')
})

/** The same rules for the forms (Standard Schema, which UForm reads). */
export const signupFormSchema = Schema.toStandardSchemaV1(SignupPayload)
export const loginFormSchema = Schema.toStandardSchemaV1(LoginPayload)
export const changeEmailFormSchema = Schema.toStandardSchemaV1(ChangeEmailPayload)

export type SignupInput = typeof SignupPayload.Type
export type LoginInput = typeof LoginPayload.Type
/** What a client sends to change the email (before normalization). */
export type ChangeEmailInput = typeof ChangeEmailPayload.Encoded

/** The user shape stored in the session and returned by the API. */
export const PublicUser = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  /** Whether they proved they own `email`. Accepting invites needs it. */
  emailVerified: Schema.Boolean
})
export type PublicUser = typeof PublicUser.Type
