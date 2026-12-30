import { request, enc } from "@/lib/api/client"
import type {
  ValidatorState,
  IndexStat,
  IndexInfo,
} from "@/lib/types"

export const indexesApi = {
  getValidator: (id: string, db: string, col: string) =>
    request<ValidatorState>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/validator`,
    ),
  updateValidator: (
    id: string,
    db: string,
    col: string,
    input: { validator: unknown; validationLevel: string; validationAction: string },
  ) =>
    request<{ saved: boolean }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/validator`,
      { method: "PUT", body: JSON.stringify(input) },
    ),
  indexStats: (id: string, db: string, col: string) =>
    request<{ indexes: IndexStat[] }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/index-stats`,
    ),
  listIndexes: (id: string, db: string, col: string) =>
    request<IndexInfo[]>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/indexes`,
    ),
  createIndex: (id: string, db: string, col: string, keys: unknown, options: unknown) =>
    request<{ name: string }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/indexes`,
      { method: "POST", body: JSON.stringify({ keys, options }) },
    ),
  updateIndex: (
    id: string,
    db: string,
    col: string,
    name: string,
    update: { hidden?: boolean; expireAfterSeconds?: number },
  ) =>
    request<{ updated: string }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/indexes/${enc(name)}`,
      { method: "PATCH", body: JSON.stringify(update) },
    ),
  dropIndex: (id: string, db: string, col: string, name: string) =>
    request<{ dropped: string }>(
      `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/indexes/${enc(name)}`,
      { method: "DELETE" },
    ),
}
