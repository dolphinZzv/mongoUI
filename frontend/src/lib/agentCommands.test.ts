import { afterEach, describe, expect, it, vi } from "vitest"

import {
  AGENT_CLIENT_COMMANDS,
  activateAgentCommandOwner,
  executeAgentCommand,
  hasAgentCommand,
  listAgentCommands,
  registerAgentCommand,
} from "@/lib/agentCommands"

afterEach(() => {
  // Every test cleans up its own registrations; this catches leaks between tests.
  vi.restoreAllMocks()
})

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

  it("resolves page scope over global regardless of registration order", async () => {
    const removePage = registerAgentCommand(
      "context.get",
      () => ({ page: "collection" }),
      { scope: "page", owner: "documents" },
    )
    const removeGlobal = registerAgentCommand(
      "context.get",
      () => ({ page: "global" }),
      { scope: "global", owner: "app" },
    )
    await expect(executeAgentCommand("context.get")).resolves.toEqual({ page: "collection" })
    removePage()
    await expect(executeAgentCommand("context.get")).resolves.toEqual({ page: "global" })
    removeGlobal()
  })

  it("resolves dialog scope over panel scope regardless of registration order", async () => {
    const removeDialog = registerAgentCommand("chart.pin", () => ({ source: "dialog" }), {
      scope: "dialog",
      owner: "chart-dialog",
    })
    const removePanel = registerAgentCommand("chart.pin", () => ({ source: "panel" }), {
      scope: "panel",
      owner: "chart-panel",
    })
    await expect(executeAgentCommand("chart.pin")).resolves.toEqual({ source: "dialog" })
    removeDialog()
    await expect(executeAgentCommand("chart.pin")).resolves.toEqual({ source: "panel" })
    removePanel()
  })

  it("replaces handlers by owner and ignores stale cleanup tokens", async () => {
    const removeOld = registerAgentCommand("chart.unpin", () => ({ version: 1 }), {
      scope: "panel",
      owner: "chart-view:docs:conn:db:col",
    })
    const removeNew = registerAgentCommand("chart.unpin", () => ({ version: 2 }), {
      scope: "panel",
      owner: "chart-view:docs:conn:db:col",
    })
    // A stale remount cleanup must not remove the current handler.
    removeOld()
    await expect(executeAgentCommand("chart.unpin")).resolves.toEqual({ version: 2 })
    removeNew()
    expect(hasAgentCommand("chart.unpin")).toBe(false)
  })

  it("does not silently choose a registration-order winner for ambiguous owners", async () => {
    const removeA = registerAgentCommand("chart.pin", () => ({ owner: "a" }), {
      scope: "panel",
      owner: "chart-a",
    })
    const removeB = registerAgentCommand("chart.pin", () => ({ owner: "b" }), {
      scope: "panel",
      owner: "chart-b",
    })
    await expect(executeAgentCommand("chart.pin")).rejects.toThrow(/ambiguous/i)
    activateAgentCommandOwner("chart-a")
    await expect(executeAgentCommand("chart.pin")).resolves.toEqual({ owner: "a" })
    activateAgentCommandOwner("chart-b")
    await expect(executeAgentCommand("chart.pin")).resolves.toEqual({ owner: "b" })
    removeA()
    await expect(executeAgentCommand("chart.pin")).resolves.toEqual({ owner: "b" })
    removeB()
  })

  it("uses explicit priority within the same scope", async () => {
    const removeLow = registerAgentCommand("view.save", () => ({ priority: "low" }), {
      scope: "page",
      owner: "low",
      priority: 1,
    })
    const removeHigh = registerAgentCommand("view.save", () => ({ priority: "high" }), {
      scope: "page",
      owner: "high",
      priority: 5,
    })
    await expect(executeAgentCommand("view.save")).resolves.toEqual({ priority: "high" })
    removeHigh()
    await expect(executeAgentCommand("view.save")).resolves.toEqual({ priority: "low" })
    removeLow()
  })
})
