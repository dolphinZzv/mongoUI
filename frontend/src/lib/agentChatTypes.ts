import type { AIProposal } from "@/lib/types"

export type StepStatus = "running" | "ok" | "error"

export interface AgentStep {
  id: string
  kind: "tool" | "client" | "proposal" | "handoff"
  name?: string
  command?: string
  args?: unknown
  result?: string
  error?: string
  status: StepStatus
  proposal?: AIProposal
  summary?: string
  reason?: string
  fallback?: boolean
}

export interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  steps?: AgentStep[]
  error?: string
}
