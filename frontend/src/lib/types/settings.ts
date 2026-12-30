export interface BackupTask {
  id: string
  name: string
  connectionId: string
  database: string
  collection: string
  format: "json" | "csv"
  intervalMinutes: number
  enabled: boolean
  createdAt: string
  lastRun?: string
  lastStatus?: "ok" | "error"
  lastError?: string
  lastFile?: string
  lastCount?: number
  /** Transient: true while the task is currently running. */
  running?: boolean
}

export interface BackupFile {
  name: string
  size: number
  modified: string
}

export interface MCPSettings {
  enabled: boolean
  read: boolean
  write: boolean
}

export interface UpdateSettings {
  auto: boolean
  intervalMinutes: number
}

export interface UpdateStatus {
  current: string
  latest: string
  updateAvailable: boolean
  installedVersion: string
  restartRequired: boolean
  lastChecked: string
  lastError?: string
}

export interface UpdateState {
  settings: UpdateSettings
  status: UpdateStatus | null
}

export interface ChangelogChange {
  kind: string
  text: string
}

export interface ChangelogScreenshot {
  url: string
  alt: string
  caption?: string
}

export interface ChangelogEntry {
  version: string
  date: string
  title: string
  changes: ChangelogChange[]
  screenshots?: ChangelogScreenshot[]
}

export interface ChangelogResult {
  currentVersion: string
  entries: ChangelogEntry[]
}

export interface MemorySettings {
  enabled: boolean
  path: string
  maxChars: number
}

export interface MemoryState {
  content: string
  settings: MemorySettings
  path: string
}

export interface MemoryUpdateInput {
  content?: string
  enabled?: boolean
  path?: string
  maxChars?: number
}

export interface FeedbackInput {
  title: string
  body: string
}

export interface FeedbackResult {
  url: string
}

export type AliasKind = "database" | "collection"

export interface AliasState {
  databases: Record<string, string>
  collections: Record<string, string>
}

export interface AliasUpdate {
  kind: AliasKind
  connectionId: string
  database: string
  collection?: string
  alias: string
}
