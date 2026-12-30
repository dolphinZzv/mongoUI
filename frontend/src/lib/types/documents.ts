import type { MongoDocument } from "./connections"

export interface FindResult {
  documents: MongoDocument[]
  /** Omitted when the request used includeTotal=false. */
  total?: number
  skip: number
  limit: number
  /** Whether another page exists in the requested direction. */
  hasMore?: boolean
  /** Exclusive _id cursors for the neighbouring pages. */
  nextCursor?: unknown
  prevCursor?: unknown
  /** True when total came from estimatedDocumentCount (empty filter). */
  totalEstimated?: boolean
  durationMs?: number
}

export interface AggregateResult {
  documents: MongoDocument[]
  count: number
  skip?: number
  limit?: number
  hasMore?: boolean
  durationMs?: number
}

export interface FindRequest {
  filter?: unknown
  sort?: unknown
  projection?: unknown
  skip?: number
  limit?: number
  /** Defaults to true. Pagination can skip the count after the first page. */
  includeTotal?: boolean
  /** Exclusive _id cursors, honoured for plain {_id: 1|-1} sorts. */
  after?: unknown
  before?: unknown
}

export interface UpdateRequest {
  filter: unknown
  update: unknown
  many?: boolean
  upsert?: boolean
}

export interface DeleteRequest {
  filter: unknown
  many?: boolean
}

export interface FieldStat {
  name: string
  count: number
  types: Record<string, number>
}

export interface SchemaResult {
  sampled: number
  fields: FieldStat[]
}

export interface SQLResult {
  documents: MongoDocument[]
  count: number
  total: number
  skip: number
  limit: number
  columns: string[] | null
  mql: Record<string, unknown>
  hasMore?: boolean
  durationMs?: number
}

export interface ScriptStatementResult {
  statement: string
  ok: boolean
  kind: "documents" | "value" | "write" | "ack" | ""
  error?: string
  documents?: MongoDocument[]
  count?: number
  value?: unknown
}

export interface ScriptResult {
  results: ScriptStatementResult[]
  summary: string
  wrote: boolean
  stdout?: string[]
}

export type TransferFormat = "json" | "csv"

export interface ExportDownload {
  blob: Blob
  filename: string
  /** Present for CSV exports, where the server can know the count up front. */
  count?: number
}

export interface ImportResult {
  insertedCount: number
}

export interface CopyVerification {
  ok?: boolean
  error?: string
  sourceCount?: number
  targetCount?: number
  countMatch?: boolean
  sampled?: number
  sampleMatch?: boolean
  sourceHash?: string
  targetHash?: string
}

export interface CopyResult {
  copied: number
  targetDatabase: string
  targetCollection: string
  indexesCopied?: number
  warnings?: string[]
  verification?: CopyVerification
}

export type ExplainVerbosity = "queryPlanner" | "executionStats" | "allPlansExecution"

export interface ExplainRequest {
  type: "find" | "aggregate"
  filter?: unknown
  sort?: unknown
  projection?: unknown
  pipeline?: unknown
  skip?: number
  limit?: number
  verbosity?: ExplainVerbosity
}
