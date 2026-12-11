declare module '#auth-utils' {
  interface User {
    id: string
    email: string
    name: string
    /** Missing in sessions from before verification existed; those accounts count as verified. */
    emailVerified?: boolean
  }
}

export {}
