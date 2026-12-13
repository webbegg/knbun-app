import { Effect } from 'effect'

/** A Promise port as an Effect service: the same methods, each an Effect. */
export type Effectful<T> = {
  readonly [K in keyof T]: T[K] extends (...args: infer A) => Promise<infer R> ? (...args: A) => Effect.Effect<R> : never
}

/**
 * The Effect face of a Promise repository (Drizzle queries are Promises), got per call
 * (e.g. once the database is ready). A rejected query is a defect: the API answers 500 and
 * logs it.
 */
export function effectPort<T extends object>(repository: Effect.Effect<T>): Effectful<T> {
  return new Proxy({} as Effectful<T>, {
    get: (_, method) => (...args: unknown[]) => Effect.flatMap(repository, repo =>
      Effect.promise(() => (repo[method as keyof T] as (...args: unknown[]) => Promise<unknown>)(...args)))
  })
}
