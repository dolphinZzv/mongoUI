import { describe, expect, it } from "vitest"

import { parseAgentSseFrame } from "@/lib/agentChat"

describe("parseAgentSseFrame", () => {
  it("parses tool and client command events from one SSE frame", () => {
    const events = parseAgentSseFrame(
      [
        'data: {"type":"tool_call","id":"c1","name":"mongoui_find","args":{"limit":5}}',
        'data: {"type":"client_command","id":"c2","command":"filter.apply","args":{"filter":{"a":1}}}',
      ].join("\n"),
    )
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ type: "tool_call", name: "mongoui_find" })
    expect(events[1]).toMatchObject({ type: "client_command", command: "filter.apply" })
  })

  it("ignores non-data and malformed frames", () => {
    expect(parseAgentSseFrame("event: message\ndata: not-json")).toEqual([])
    expect(parseAgentSseFrame('data: {"type":"assistant","content":"ok"}')).toEqual([
      { type: "assistant", content: "ok" },
    ])
  })
})
