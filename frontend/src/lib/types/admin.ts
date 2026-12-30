import type { MongoDocument } from "./connections"

export interface ValidatorState {
  validator?: unknown
  validationLevel?: string
  validationAction?: string
}

export interface IndexStat {
  name: string
  key: Record<string, unknown>
  host?: string
  accesses?: { ops?: number; since?: string }
  [key: string]: unknown
}

export interface IndexInfo {
  v?: number
  key: Record<string, unknown>
  name: string
  unique?: boolean
  sparse?: boolean
  hidden?: boolean
  expireAfterSeconds?: number
  partialFilterExpression?: unknown
  collation?: unknown
  weights?: Record<string, number>
  default_language?: string
  language_override?: string
  wildcardProjection?: unknown
  [key: string]: unknown
}

export type Selection =
  | { kind: "welcome" }
  | { kind: "dashboard" }
  | { kind: "connection"; connectionId: string }
  | { kind: "collection"; connectionId: string; database: string; collection: string }

export interface SearchHit {
  collection: string
  count: number
  sample: MongoDocument[]
}

export interface ProfileResult {
  enabled: boolean
  entries: MongoDocument[]
}

export interface AIProposal {
  id: string
  tool: string
  operation: "insert" | "update" | "delete" | string
  connectionId: string
  database: string
  collection: string
  summary: string
  count: number
  rollbackable: boolean
  preview: unknown
  status: "pending" | "approved" | "applying" | "applied" | "failed" | "rejected" | "rolled_back" | string
  createdBy?: string
  createdAt?: string
  updatedAt?: string
  approvedBy?: string
  approvedAt?: string
  rejectedBy?: string
  appliedAt?: string
  rolledBackAt?: string
  error?: string
  result?: string
}

export interface AuditEntry {
  time: string
  actor?: string
  tokenId?: string
  ip?: string
  connectionId?: string
  database?: string
  collection?: string
  method: string
  operation: string
  path: string
  status: number
  error?: string
}

export interface SearchResult {
  term: string
  mode: "value" | "field"
  results: SearchHit[]
  scanned?: number
  totalCollections?: number
  truncated?: boolean
  timedOut?: boolean
  failed?: number
  durationMs?: number
}

/** A named, team-shared dashboard layout over pinned chart views. */
