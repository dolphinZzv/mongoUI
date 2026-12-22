import { describe, expect, it } from "vitest"

import {
  AGENT_CLIENT_COMMANDS,
  executeAgentCommand,
  hasAgentCommand,
  listAgentCommands,
  registerAgentCommand,
} from "@/lib/agentCommands"

describe("agent client commands", () => {
  it("executes registered commands and unregisters cleanly", async () => {
    const cleanup = registerAgentCommand("filter.apply", async (args) => ({
      applied: true,
      filter: args.filter,
    }))
    expect(hasAgentCommand("filter.apply")).toBe(true)
    await expect(executeAgentCommand("filter.apply", { filter: { a: 1 } })).resolves.toEqual({
      applied: true,
      filter: { a: 1 },
    })
    cleanup()
    expect(hasAgentCommand("filter.apply")).toBe(false)
    await expect(executeAgentCommand("filter.apply")).rejects.toThrow("not available")
  })

  it("exposes the chart operation commands", () => {
    expect(AGENT_CLIENT_COMMANDS).toEqual(
      expect.arrayContaining([
        "chart.open",
        "chart.update",
        "chart.get",
        "chart.close",
        "chart.refresh",
        "chart.drilldown",
        "js.eval",
      ]),
    )
  })

  it("lists currently registered commands", () => {
    const cleanup = registerAgentCommand("test.command", () => ({ ok: true }))
    expect(listAgentCommands()).toContain("test.command")
    cleanup()
    expect(listAgentCommands()).not.toContain("test.command")
  })

  it("rejects unknown commands", async () => {
    await expect(executeAgentCommand("unknown.command")).rejects.toThrow("not available")
  })

  it("lets a page-level handler override and restore the global fallback", async () => {
    const removeGlobal = registerAgentCommand("context.get", () => ({ page: "global" }))
    const removePage = registerAgentCommand("context.get", () => ({ page: "collection" }))
    await expect(executeAgentCommand("context.get")).resolves.toEqual({ page: "collection" })
    removePage()
    await expect(executeAgentCommand("context.get")).resolves.toEqual({ page: "global" })
    removeGlobal()
  })
})
