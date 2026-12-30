import { storageGet } from "@/lib/storage"
import type { ChatMessage } from "@/lib/agentChatTypes"

export interface PersistedState {
  conversationId: string | null
  messages: ChatMessage[]
}

export const STORAGE_KEY = "mongoui-agent-chat"
export const POSITION_KEY = "mongoui-agent-dock-position"
export const MAX_STORED_MESSAGES = 24
export const MAX_SERVER_MESSAGES = 100

export interface DockPosition {
  x: number
  y: number
}

export function loadPosition(): DockPosition | null {
  const raw = storageGet(POSITION_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<DockPosition>
    if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null
    return { x: parsed.x, y: parsed.y }
  } catch {
    return null
  }
}

export function uid(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function loadPersisted(): PersistedState {
  const raw = storageGet(STORAGE_KEY)
  if (!raw) return { conversationId: null, messages: [] }
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    return {
      conversationId: typeof parsed.conversationId === "string" ? parsed.conversationId : null,
      messages: Array.isArray(parsed.messages) ? (parsed.messages as ChatMessage[]) : [],
    }
  } catch {
    return { conversationId: null, messages: [] }
  }
}

export function sanitizePersistedMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.slice(-MAX_STORED_MESSAGES).map((message) => ({
    ...message,
    steps: message.steps?.map((step) => ({
      id: step.id,
      kind: step.kind,
      name: step.name,
      command: step.command,
      status: step.status,
      error: step.error,
      summary: step.summary,
      reason: step.reason,
      fallback: step.fallback,
      proposal: step.proposal
        ? {
            id: step.proposal.id,
            tool: step.proposal.tool,
            operation: step.proposal.operation,
            connectionId: step.proposal.connectionId,
            database: step.proposal.database,
            collection: step.proposal.collection,
            summary: step.proposal.summary,
            count: step.proposal.count,
            rollbackable: step.proposal.rollbackable,
            preview: null,
            status: step.proposal.status,
            createdBy: step.proposal.createdBy,
            createdAt: step.proposal.createdAt,
            updatedAt: step.proposal.updatedAt,
          }
        : undefined,
    })),
  }))
}

export function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}
