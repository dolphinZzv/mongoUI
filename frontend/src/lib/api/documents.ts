import { request, enc, download } from "@/lib/api/client"
import type {
  MongoDocument,
  FindResult,
  AggregateResult,
  FindRequest,
  UpdateRequest,
  DeleteRequest,
  SQLResult,
  ScriptResult,
  TransferFormat,
  ImportResult,
  CopyResult,
  ExplainRequest,
  ProfileResult,
  AIProposal,
  AuditEntry,
  SearchResult,
  DashboardConfig,
  DashboardList,
} from "@/lib/types"

export const documentsApi = {
  find: (id: string, db: string, col: string, req: FindRequest, signal?: AbortSignal) =>
    request<FindResult>(`/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/find`, {
      method: "POST",
      body: JSON.stringify(req),
      signal,
    }),
  searchDatabase: (
    id: string,
    db: string,
    req: {
      term: string
      field?: string
      mode?: "value" | "field"
      limit?: number
      maxCollections?: number
    },
  ) =>
    request<SearchResult>(`/connections/${id}/databases/${enc(db)}/search`, {
      method: "POST",
      body: JSON.stringify(req),
    }),
  getDashboards: () => request<DashboardList>("/dashboards", { cache: "no-store" }),
  saveDashboards: (dashboards: DashboardConfig[], version?: number) =>
    request<DashboardList>("/dashboards", {
      method: "PUT",
      body: JSON.stringify({ dashboards, version }),
    }),
  listAudit: (params?: { connectionId?: string; limit?: number }) => {
    const query = new URLSearchParams()
    if (params?.connectionId) query.set("connectionId", params.connectionId)
    if (params?.limit) query.set("limit", String(params.limit))
    const suffix = query.toString()
    return request<{ entries: AuditEntry[] }>(`/audit${suffix ? `?${suffix}` : ""}`)
  },
  exportAudit: (params?: { connectionId?: string; limit?: number }) => {
    const query = new URLSearchParams({ format: "jsonl" })
    if (params?.connectionId) query.set("connectionId", params.connectionId)
    if (params?.limit) query.set("limit", String(params.limit))
    return download(`/audit/export?${query.toString()}`)
  },
  listAIProposals: () =>
    request<{ proposals: AIProposal[] }>("/ai/proposals", { cache: "no-store" }),
  approveAIProposal: (id: string) =>
    request<{ approved: boolean }>(`/ai/proposals/${enc(id)}/approve`, { method: "POST" }),
  rejectAIProposal: (id: string) =>
    request<{ rejected: boolean }>(`/ai/proposals/${enc(id)}/reject`, { method: "POST" }),
  applyAIProposal: (id: string) =>
    request<{ applied: boolean; result?: string }>(`/ai/proposals/${enc(id)}/apply`, {
      method: "POST",
    }),
  rollbackAIProposal: (id: string) =>
    request<{ rolledBack: boolean }>(`/ai/proposals/${enc(id)}/rollback`, { method: "POST" }),
  databaseProfile: (id: string, db: string, params?: { limit?: number; minMillis?: number }) => {
    const query = new URLSearchParams()
    if (params?.limit) query.set("limit", String(params.limit))
    if (params?.minMillis) query.set("minMillis", String(params.minMillis))
    const suffix = query.toString()
    return request<ProfileResult>(
      `/connections/${id}/databases/${enc(db)}/profile${suffix ? `?${suffix}` : ""}`,
    )
  },
  insert: (id: string, db: string, col: string, documents: MongoDocument[]) =>
    request<{ insertedCount: number; insertedIds: unknown[] }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/insert`,
      { method: "POST", body: JSON.stringify({ documents }) },
    ),
  update: (id: string, db: string, col: string, req: UpdateRequest) =>
    request<{ matchedCount: number; modifiedCount: number; upsertedCount: number }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/update`,
      { method: "POST", body: JSON.stringify(req) },
    ),
  remove: (id: string, db: string, col: string, req: DeleteRequest) =>
    request<{ deletedCount: number }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/delete`,
      { method: "POST", body: JSON.stringify(req) },
    ),
  watchUrl: (id: string, db: string, col: string, filter: string) =>
    `/api/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/watch?filter=${encodeURIComponent(filter)}`,
  aggregate: (
    id: string,
    db: string,
    col: string,
    pipeline: unknown[],
    limit?: number,
    signal?: AbortSignal,
    skip?: number,
  ) =>
    request<AggregateResult>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/aggregate`,
      { method: "POST", body: JSON.stringify({ pipeline, limit, skip }), signal },
    ),
  explain: (id: string, db: string, col: string, req: ExplainRequest) =>
    request<Record<string, unknown>>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/explain`,
      { method: "POST", body: JSON.stringify(req) },
    ),
  exportDocuments: (
    id: string,
    db: string,
    col: string,
    req: { format: TransferFormat; filter?: unknown; sort?: unknown; projection?: unknown; limit?: number },
  ) =>
    download(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/export`,
      { method: "POST", body: JSON.stringify(req) },
    ),
  importDocuments: (
    id: string,
    db: string,
    col: string,
    req: { format: TransferFormat; content: string; drop?: boolean },
  ) =>
    request<ImportResult>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/import`,
      { method: "POST", body: JSON.stringify(req) },
    ),
  copyCollection: (
    id: string,
    db: string,
    col: string,
    req: {
      targetConnectionId?: string
      targetDatabase: string
      targetCollection: string
      filter?: unknown
      dropTarget?: boolean
      copyIndexes?: boolean
      verify?: boolean
      fieldMap?: Record<string, string>
      excludeFields?: string[]
    },
  ) =>
    request<CopyResult>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/copy`,
      { method: "POST", body: JSON.stringify(req) },
    ),

  runSQL: (
    id: string,
    db: string,
    query: string,
    limit?: number,
    signal?: AbortSignal,
    skip?: number,
  ) =>
    request<SQLResult>(`/connections/${id}/databases/${enc(db)}/sql`, {
      method: "POST",
      body: JSON.stringify({ query, limit, skip }),
      signal,
    }),
  runScript: (id: string, db: string, script: string, limit?: number, signal?: AbortSignal) =>
    request<ScriptResult>(`/connections/${id}/databases/${enc(db)}/script`, {
      method: "POST",
      body: JSON.stringify({ script, limit }),
      signal,
    }),

}
