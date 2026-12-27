import * as React from "react"

import { registerAgentCommand } from "@/lib/agentCommands"
import { api } from "@/lib/api"

/** Registers read-only changelog commands globally. */
export function useChangelogAgentCommands() {
  React.useEffect(() => {
    const cleanups = [
      registerAgentCommand("changelog.list", async (args) => {
        const raw = typeof args.limit === "number" ? args.limit : Number(args.limit)
        const limit = Number.isFinite(raw) && raw > 0 ? Math.min(50, Math.floor(raw)) : 20
        return await api.getChangelog(limit)
      }),
      registerAgentCommand("changelog.latest", async () => {
        const result = await api.getChangelog(1)
        return {
          currentVersion: result.currentVersion,
          entry: result.entries[0] ?? null,
        }
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [])
}
