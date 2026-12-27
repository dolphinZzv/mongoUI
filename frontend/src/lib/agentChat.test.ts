import { afterEach, describe, expect, it, vi } from "vitest"

import { handoffAgentChat, parseAgentSseFrame, streamAgentChat } from "@/lib/agentChat"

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

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("streamAgentChat", () => {
  it("resolves after a done event and rejects streams without one", async () => {
    const makeResponse = (body: string) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(body))
            controller.close()
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      )
    const events: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makeResponse('data: {"type":"assistant","content":"ok"}\n\ndata: {"type":"done"}\n\n')),
    )
    await streamAgentChat(
      { message: "hi", context: {} },
      { onEvent: (event) => events.push(event.type) },
    )
    expect(events).toEqual(["assistant", "done"])

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makeResponse('data: {"type":"assistant","content":"partial"}\n\n')),
    )
    await expect(
      streamAgentChat({ message: "hi", context: {} }, { onEvent: () => undefined }),
    ).rejects.toThrow("completion event")
  })
})

describe("handoffAgentChat", () => {
  it("posts the handoff request and returns the summary", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("/api/ai/agent/handoff")
      expect(init?.method).toBe("POST")
      expect(JSON.parse(String(init?.body))).toEqual({
        conversationId: "c1",
        context: { page: "collection" },
      })
      return new Response(
        JSON.stringify({
          data: {
            summary: "## Goal\nContinue",
            fallback: false,
            compacted: true,
            messagesBefore: 6,
            messagesAfter: 2,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    await expect(
      handoffAgentChat({ conversationId: "c1", context: { page: "collection" } }),
    ).resolves.toEqual({
      summary: "## Goal\nContinue",
      fallback: false,
      compacted: true,
      messagesBefore: 6,
      messagesAfter: 2,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("surfaces API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "conversation not found" }), { status: 404 })),
    )
    await expect(handoffAgentChat({ conversationId: "missing" })).rejects.toThrow(
      "conversation not found",
    )
  })
})
