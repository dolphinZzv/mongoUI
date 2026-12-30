export type AIProvider = "openai" | "gemini" | "anthropic" | "opencode" | "adk"

export interface AIModel {
  id: string
  name?: string
}

export type OpenAIAPIMode = "chat" | "responses"

export interface AISettings {
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  openCodeSessionID: string
  systemPrompt: string
  chatHistoryMode: "local" | "server"
  allowAgentJS: boolean
  allowAgentScript: boolean
  handoffMode: "auto" | "manual"
  handoffMessageThreshold: number
  handoffTokenThreshold: number
  handoffCharThreshold: number
  handoffPrompt: string
  agentMaxSteps: number
  agentTurnTimeoutSeconds: number
  agentCommandWaitSeconds: number
  agentScriptTimeoutSeconds: number
  agentToolResultMaxChars: number
  handoffTimeoutSeconds: number
  handoffTranscriptMaxChars: number
  handoffSummaryMaxChars: number
  aiRequestTimeoutSeconds: number
  agentSupported: boolean
  hasAPIKey: boolean
  hasADKToken: boolean
}

export interface AISettingsInput {
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  apiKey?: string
  clearAPIKey?: boolean
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  adkToken?: string
  clearADKToken?: boolean
  openCodeSessionID?: string
  systemPrompt?: string
  chatHistoryMode?: "local" | "server"
  allowAgentJS?: boolean
  allowAgentScript?: boolean
  handoffMode?: "auto" | "manual"
  handoffMessageThreshold?: number
  handoffTokenThreshold?: number
  handoffCharThreshold?: number
  handoffPrompt?: string
  agentMaxSteps?: number
  agentTurnTimeoutSeconds?: number
  agentCommandWaitSeconds?: number
  agentScriptTimeoutSeconds?: number
  agentToolResultMaxChars?: number
  handoffTimeoutSeconds?: number
  handoffTranscriptMaxChars?: number
  handoffSummaryMaxChars?: number
  aiRequestTimeoutSeconds?: number
}

export interface AIProfile {
  id: string
  name: string
  provider: AIProvider | ""
  baseURL: string
  model: string
  apiMode: OpenAIAPIMode | ""
  adkEndpoint: string
  adkAppName: string
  adkUserID: string
  openCodeSessionID: string
  hasAPIKey: boolean
  hasADKToken: boolean
  apiKeyMasked: string
  adkTokenMasked: string
  updatedAt: string
}

export interface AIProfileInput {
  id?: string
  name: string
  provider: AIProvider | ""
  baseURL?: string
  model?: string
  apiMode?: OpenAIAPIMode | ""
  apiKey?: string
  clearAPIKey?: boolean
  adkEndpoint?: string
  adkAppName?: string
  adkUserID?: string
  adkToken?: string
  clearADKToken?: boolean
  openCodeSessionID?: string
}

export interface AIProfileList {
  activeProfileId: string
  profiles: AIProfile[]
}

export interface AIProfileSelectResult {
  activeProfileId: string
  settings: AISettings
}

export interface AgentConversationSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

export interface AgentConversation extends AgentConversationSummary {
  messages: unknown[]
  revision: number
}

export interface AITestResult {
  provider: string
  model: string
}

export interface AIFilterInput {
  description: string
  connectionId: string
  database: string
  collection: string
  fields: string[]
  fieldTypes: Record<string, string>
}

export interface AIFilterResult {
  filter: Record<string, unknown>
  provider: string
  model: string
}

export interface AIFixMQLInput {
  query: string
  error: string
  description?: string
  connectionId: string
  database: string
  collection: string
  fields: string[]
  fieldTypes: Record<string, string>
}
