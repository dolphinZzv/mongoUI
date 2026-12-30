import * as React from "react"

import { registerAgentCommand, type AgentCommandHandler } from "@/lib/agentCommands"
import { api } from "@/lib/api"
import type { AIProfileInput } from "@/lib/types"

/** Registers multi-BYOK profile management commands globally. */
export function useByokAgentCommands() {
  React.useEffect(() => {
    const register = (name: string, handler: AgentCommandHandler) =>
      registerAgentCommand(name, handler, { scope: "global", owner: "app:byok" })
    const findProfile = async (selector: unknown) => {
      const query = typeof selector === "string" ? selector.trim() : ""
      if (!query) throw new Error("A profile id or name is required")
      const result = await api.listAIProfiles()
      const match =
        result.profiles.find((profile) => profile.id === query) ??
        result.profiles.find((profile) => profile.name.toLowerCase() === query.toLowerCase())
      if (!match) throw new Error(`BYOK profile not found: ${query}`)
      return match
    }
    const cleanups = [
      register("byok.list", async () => {
        return await api.listAIProfiles()
      }),
      register("byok.add", async (args) => {
        const name = typeof args.name === "string" ? args.name.trim() : ""
        if (!name) throw new Error("byok.add requires a profile name")
        const input: AIProfileInput = {
          name,
          provider: (typeof args.provider === "string" ? args.provider : "") as AIProfileInput["provider"],
          baseURL: typeof args.baseURL === "string" ? args.baseURL : undefined,
          model: typeof args.model === "string" ? args.model : undefined,
          apiMode: typeof args.apiMode === "string" ? (args.apiMode as AIProfileInput["apiMode"]) : undefined,
          apiKey: typeof args.apiKey === "string" ? args.apiKey : undefined,
          adkEndpoint: typeof args.adkEndpoint === "string" ? args.adkEndpoint : undefined,
          adkAppName: typeof args.adkAppName === "string" ? args.adkAppName : undefined,
          adkUserID: typeof args.adkUserID === "string" ? args.adkUserID : undefined,
          adkToken: typeof args.adkToken === "string" ? args.adkToken : undefined,
          openCodeSessionID:
            typeof args.openCodeSessionID === "string" ? args.openCodeSessionID : undefined,
        }
        const result = await api.saveAIProfile(input)
        return { ok: true, profile: result.profile, activeProfileId: result.activeProfileId }
      }),
      register("byok.remove", async (args) => {
        const profile = await findProfile(args.id ?? args.name)
        const result = await api.deleteAIProfile(profile.id)
        return { ok: true, deleted: profile.id, activeProfileId: result.activeProfileId }
      }),
      register("byok.select", async (args) => {
        const profile = await findProfile(args.id ?? args.name)
        const result = await api.selectAIProfile(profile.id)
        return {
          ok: true,
          activeProfileId: result.activeProfileId,
          provider: result.settings.provider,
          model: result.settings.model,
          profile: { id: profile.id, name: profile.name },
        }
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [])
}
