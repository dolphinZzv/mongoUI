import { describe, expect, it } from "vitest"

import {
  executeAgentCommand,
  hasAgentCommand,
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

  it("rejects unknown commands", async () => {
    await expect(executeAgentCommand("unknown.command")).rejects.toThrow("not available")
  })
})
