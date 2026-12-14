import { and, eq, gte, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { agentRuns, agentSettings } from '../db/schema'
import type { AgentRunRepository, AgentSettingsRecord, AgentSettingsRepository } from '../domain/ports'

export function createAgentSettingsRepository(db: Db): AgentSettingsRepository {
  return {
    async find(workspaceId) {
      const [row] = await db.select().from(agentSettings).where(eq(agentSettings.workspaceId, workspaceId)).limit(1)
      return row satisfies AgentSettingsRecord | undefined
    },

    async save(record) {
      const { workspaceId, ...rest } = record
      await db.insert(agentSettings).values(record).onConflictDoUpdate({ target: agentSettings.workspaceId, set: rest })
    },

    async clearApiKey(workspaceId, at, by) {
      await db.update(agentSettings)
        .set({ auth: 'subscription', apiKeyCiphertext: null, apiKeyHint: null, updatedAt: at, updatedBy: by })
        .where(eq(agentSettings.workspaceId, workspaceId))
    }
  }
}

export function createAgentRunRepository(db: Db): AgentRunRepository {
  return {
    async record(run) {
      await db.insert(agentRuns).values(run)
    },

    async costSince(workspaceId, since) {
      const [row] = await db.select({ total: sql<number>`coalesce(sum(${agentRuns.costUsd}), 0)` })
        .from(agentRuns)
        .where(and(eq(agentRuns.workspaceId, workspaceId), gte(agentRuns.startedAt, since)))
      return Number(row?.total ?? 0)
    }
  }
}
