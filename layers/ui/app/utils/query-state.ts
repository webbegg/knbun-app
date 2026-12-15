/**
 * What a query has to show. `loading`: nothing yet. `failed`: it errored and nothing was ever
 * loaded, so show the error, never an empty state. `stale`: a refetch failed over data loaded
 * before, so keep the data and say it may be out of date. `ready`: the data, empty included.
 */
export type QueryState = 'loading' | 'failed' | 'stale' | 'ready'

export const queryState = ({ data, error }: { data: unknown, error: unknown }): QueryState =>
  data === undefined
    ? error ? 'failed' : 'loading'
    : error ? 'stale' : 'ready'
