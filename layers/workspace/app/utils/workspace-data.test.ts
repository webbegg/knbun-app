import { describe, expect, it } from 'vitest'
import { registerWorkspaceData, workspaceDataKeys } from './workspace-data'

describe('workspaceDataKeys', () => {
  it('lists the query keys layers registered for workspace-wide data, for one workspace', () => {
    registerWorkspaceData('labels', slug => ['labels', slug])
    registerWorkspaceData('projects', slug => ['projects', slug])
    // Registering again (say, on hot reload) replaces, never duplicates.
    registerWorkspaceData('labels', slug => ['labels', slug])

    expect(workspaceDataKeys('acme')).toEqual([['labels', 'acme'], ['projects', 'acme']])
  })
})
