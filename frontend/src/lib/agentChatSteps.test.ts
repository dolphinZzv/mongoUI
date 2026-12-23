import { describe, expect, it } from "vitest"

import { groupAgentSteps } from "@/lib/agentChatSteps"
import type { AgentStep } from "@/lib/agentChatTypes"

function step(id: string, kind: AgentStep["kind"]): AgentStep {
  return { id, kind, status: "ok" }
}

describe("groupAgentSteps", () => {
  it("groups consecutive tool and client calls", () => {
    const segments = groupAgentSteps([
      step("t1", "tool"),
      step("t2", "tool"),
      step("c1", "client"),
    ])
    expect(segments).toHaveLength(1)
    expect(segments[0]).toMatchObject({
      type: "group",
      id: "group-t1",
      steps: [{ id: "t1" }, { id: "t2" }, { id: "c1" }],
    })
  })

  it("keeps proposals and handoffs in order between groups", () => {
    const segments = groupAgentSteps([
      step("t1", "tool"),
      step("p1", "proposal"),
      step("t2", "tool"),
      step("t3", "tool"),
      step("h1", "handoff"),
    ])
    expect(segments.map((segment) => segment.type)).toEqual([
      "group",
      "single",
      "group",
      "single",
    ])
    expect(segments[1]).toMatchObject({ type: "single", step: { id: "p1" } })
    expect(segments[3]).toMatchObject({ type: "single", step: { id: "h1" } })
  })
})
