export interface AgentStreamEvent {
  type: string
  id?: string
  name?: string
  command?: string
  args?: Record<string, unknown>
  result?: string
  isError?: boolean
  ok?: boolean
  error?: string
  content?: string
  status?: string
  reason?: string
  fallback?: boolean
  proposal?: unknown
}

export interface AgentChatInput {
  conversationId?: string
  message: string
  context: Record<string, unknown>
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (body && typeof body.error === "string") return body.error
  } catch {
    /* non-JSON error */
  }
  return res.statusText || `Request failed with status ${res.status}`
}

/** POST a chat turn and consume the backend SSE event stream. */
export async function streamAgentChat(
  input: AgentChatInput,
  options: {
    signal?: AbortSignal
    onEvent: (event: AgentStreamEvent) => void
  },
): Promise<void> {
  const res = await fetch("/api/ai/agent/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(input),
    signal: options.signal,
  })
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("mongoui-unauthorized"))
    throw new Error(await errorMessage(res))
  }
  const reader = res.body?.getReader()
  if (!reader) throw new Error("Streaming response is not available")
  const decoder = new TextDecoder()
  let buffer = ""
  let sawDone = false
  const consumeFrame = (frame: string) => {
    for (const event of parseAgentSseFrame(frame)) {
      if (event.type === "done") sawDone = true
      options.onEvent(event)
    }
  }
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let boundary = buffer.indexOf("\n\n")
    while (boundary >= 0) {
      consumeFrame(buffer.slice(0, boundary))
      buffer = buffer.slice(boundary + 2)
      if (sawDone) break
      boundary = buffer.indexOf("\n\n")
    }
    if (sawDone) {
      try {
        await reader.cancel()
      } catch {
        /* the stream may already be closed */
      }
      break
    }
  }
  buffer += decoder.decode()
  if (!sawDone && buffer.trim()) consumeFrame(buffer)
  if (!sawDone) {
    throw new Error("The assistant stream ended before its completion event; please retry.")
  }
}

/** Parse one SSE frame into agent events, ignoring malformed data lines. */
export function parseAgentSseFrame(frame: string): AgentStreamEvent[] {
  const events: AgentStreamEvent[] = []
  for (const line of frame.split("\n")) {
    if (!line.startsWith("data:")) continue
    const data = line.slice(5).trim()
    if (!data) continue
    try {
      events.push(JSON.parse(data) as AgentStreamEvent)
    } catch {
      /* ignore malformed frame */
    }
  }
  return events
}

export async function postAgentCommandResult(input: {
  conversationId: string
  commandId: string
  ok: boolean
  result?: unknown
  error?: string
}): Promise<void> {
  const res = await fetch("/api/ai/agent/command-result", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("mongoui-unauthorized"))
    throw new Error(await errorMessage(res))
  }
}

export interface AgentHandoffResult {
  summary: string
  fallback: boolean
  compacted: boolean
  messagesBefore: number
  messagesAfter: number
}

/** Manually compact the current conversation into a handoff brief. */
export async function handoffAgentChat(input: {
  conversationId: string
  context?: Record<string, unknown>
}): Promise<AgentHandoffResult> {
  const res = await fetch("/api/ai/agent/handoff", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("mongoui-unauthorized"))
    throw new Error(await errorMessage(res))
  }
  const body = (await res.json()) as
    | AgentHandoffResult
    | { data?: AgentHandoffResult }
  if (body && typeof body === "object" && "data" in body && body.data) {
    return body.data
  }
  return body as AgentHandoffResult
}
