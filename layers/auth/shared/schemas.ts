import { z } from 'zod'

const email = z.string().trim().toLowerCase().max(254).pipe(z.email())

export const signupSchema = z.object({
  email,
  name: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(128)
})

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128)
})

export const changeEmailSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password').max(128)
})

export type SignupInput = z.infer<typeof signupSchema>
export type LoginInput = z.infer<typeof loginSchema>
export type ChangeEmailInput = z.input<typeof changeEmailSchema>

/** The user shape stored in the session and returned by the API. */
export interface PublicUser {
  id: string
  email: string
  name: string
  /** Whether they proved they own `email`. Accepting invites needs it. */
  emailVerified: boolean
}
