import { request, enc } from "@/lib/api/client"
import type {
  AIModel,
  AISettings,
  AISettingsInput,
  AIProfile,
  AIProfileInput,
  AIProfileList,
  AIProfileSelectResult,
  AgentConversationSummary,
  AgentConversation,
  AITestResult,
  AIFilterInput,
  AIFilterResult,
  AIFixMQLInput,
} from "@/lib/types"

export const aiApi = {
  getAISettings: () => request<AISettings>("/ai"),
  updateAISettings: (input: AISettingsInput) =>
    request<AISettings>("/ai", { method: "PUT", body: JSON.stringify(input) }),
  testAISettings: (input: AISettingsInput) =>
    request<AITestResult>("/ai/test", { method: "POST", body: JSON.stringify(input) }),
  listAIProfiles: () => request<AIProfileList>("/ai/profiles", { cache: "no-store" }),
  saveAIProfile: (input: AIProfileInput) =>
    request<{ profile: AIProfile; activeProfileId: string }>("/ai/profiles", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteAIProfile: (id: string) =>
    request<{ deleted: boolean; activeProfileId: string }>(`/ai/profiles/${enc(id)}`, {
      method: "DELETE",
    }),
  selectAIProfile: (id: string) =>
    request<AIProfileSelectResult>(`/ai/profiles/${enc(id)}/select`, { method: "POST" }),
  listAIModels: (input: AISettingsInput) =>
    request<{ provider: string; models: AIModel[] }>("/ai/models", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  listSavedAIModels: () =>
    request<{ provider: string; models: AIModel[] }>("/ai/models", { cache: "no-store" }),
  updateAIModel: (model: string) =>
    request<AISettings>("/ai/model", {
      method: "PUT",
      body: JSON.stringify({ model }),
    }),
  generateAIFilter: (input: AIFilterInput) =>
    request<AIFilterResult>("/ai/filter", { method: "POST", body: JSON.stringify(input) }),
  listAgentConversations: () =>
    request<{ conversations: AgentConversationSummary[] }>("/ai/agent/conversations", {
      cache: "no-store",
    }),
  getAgentConversation: (id: string) =>
    request<AgentConversation>(`/ai/agent/conversations/${enc(id)}`, { cache: "no-store" }),
  saveAgentConversation: (
    id: string,
    body: { title: string; messages: unknown[]; revision?: number },
  ) =>
    request<AgentConversation>(`/ai/agent/conversations/${enc(id)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteAgentConversation: (id: string) =>
    request<{ deleted: boolean }>(`/ai/agent/conversations/${enc(id)}`, { method: "DELETE" }),
  fixMQL: (input: AIFixMQLInput) =>
    request<AIFilterResult>("/ai/fix-mql", { method: "POST", body: JSON.stringify(input) }),

}
