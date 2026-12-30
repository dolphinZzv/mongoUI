import { request, enc } from "@/lib/api/client"
import type {
  BackupTask,
  BackupFile,
  MCPSettings,
  UpdateSettings,
  UpdateStatus,
  UpdateState,
  ChangelogResult,
  MemoryState,
  MemoryUpdateInput,
  FeedbackInput,
  FeedbackResult,
  AliasState,
  AliasUpdate,
} from "@/lib/types"

export const settingsApi = {
  listBackups: () => request<{ tasks: BackupTask[] }>("/backups"),
  createBackup: (task: {
    name?: string
    connectionId: string
    database: string
    collection: string
    format?: string
    intervalMinutes?: number
    enabled?: boolean
    filter?: unknown
  }) => request<BackupTask>("/backups", { method: "POST", body: JSON.stringify(task) }),
  updateBackup: (id: string, update: { enabled?: boolean; intervalMinutes?: number }) =>
    request<BackupTask>(`/backups/${enc(id)}`, { method: "PATCH", body: JSON.stringify(update) }),
  deleteBackup: (id: string) =>
    request<{ deleted: string }>(`/backups/${enc(id)}`, { method: "DELETE" }),
  runBackup: (id: string) =>
    request<{ started: boolean }>(`/backups/${enc(id)}/run`, { method: "POST" }),
  listBackupFiles: (id: string) => request<{ files: BackupFile[] }>(`/backups/${enc(id)}/files`),
  restoreBackup: (id: string, file: string, drop: boolean) =>
    request<{ insertedCount: number; verified?: boolean }>(`/backups/${enc(id)}/restore`, {
      method: "POST",
      body: JSON.stringify({ file, drop }),
    }),

  mcpSettings: () => request<MCPSettings>("/mcp"),
  updateMcpSettings: (input: Partial<MCPSettings>) =>
    request<MCPSettings>("/mcp", { method: "PUT", body: JSON.stringify(input) }),

  telemetrySettings: () => request<{ errorTracking: boolean }>("/telemetry", { cache: "no-store" }),
  updateTelemetrySettings: (errorTracking: boolean) =>
    request<{ errorTracking: boolean }>("/telemetry", {
      method: "PUT",
      body: JSON.stringify({ errorTracking }),
    }),

  getMemory: () => request<MemoryState>("/memory", { cache: "no-store" }),
  updateMemory: (input: MemoryUpdateInput) =>
    request<MemoryState>("/memory", { method: "PUT", body: JSON.stringify(input) }),
  getChangelog: (limit?: number) =>
    request<ChangelogResult>(`/changelog${limit ? `?limit=${encodeURIComponent(String(limit))}` : ""}`, {
      cache: "no-store",
    }),
  getUpdate: () => request<UpdateState>("/update"),
  updateUpdateSettings: (input: Partial<UpdateSettings>) =>
    request<UpdateSettings>("/update", { method: "PUT", body: JSON.stringify(input) }),
  checkUpdate: () => request<UpdateStatus>("/update/check", { method: "POST" }),
  installUpdate: () => request<UpdateStatus>("/update/install", { method: "POST" }),

  submitFeedback: (input: FeedbackInput) =>
    request<FeedbackResult>("/feedback", { method: "POST", body: JSON.stringify(input) }),

  getAliases: () => request<AliasState>("/aliases"),
  updateAlias: (input: AliasUpdate) =>
    request<AliasState>("/aliases", { method: "PATCH", body: JSON.stringify(input) }),

}
