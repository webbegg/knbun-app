export interface AgentRecord {
  id: string
  name: string
  createdAt: number
}

export interface AgentRepository {
  /** Atomically creates the agent's account, its workspace membership and membership of every team. */
  create(workspaceId: string, agent: AgentRecord): Promise<void>
  /** Agents that are currently members of the workspace, oldest first. */
  listInWorkspace(workspaceId: string): Promise<AgentRecord[]>
  isInWorkspace(workspaceId: string, agentId: string): Promise<boolean>
  /**
   * Removes the agent from the workspace and its teams, unassigns its issues (recorded as
   * done by `actorId`) and revokes its tokens. The account stays, for history.
   */
  remove(workspaceId: string, agentId: string, actorId: string, at: number): Promise<void>
}
