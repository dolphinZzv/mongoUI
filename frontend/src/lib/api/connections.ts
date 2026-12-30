import { request, enc, post } from "@/lib/api/client"
import { createQueryCache } from "@/lib/queryCache"
import type {
  Connection,
  ConnectionInput,
  DatabaseUser,
  DatabaseUserInput,
  DatabaseUserUpdate,
  DatabaseList,
  CollectionInfo,
  SchemaResult,
} from "@/lib/types"

const schemaCache = createQueryCache<SchemaResult>(30_000, 80)
const statsCache = createQueryCache<Record<string, unknown>>(15_000, 80)
const databaseStatsCache = createQueryCache<Record<string, unknown>>(15_000, 40)

export const connectionsApi = {
  listConnections: () => request<Connection[]>("/connections"),
  // getConnection returns the full record (used when editing); the list is redacted.
  getConnection: (id: string) => request<Connection>(`/connections/${id}`),
  createConnection: (input: ConnectionInput) =>
    request<Connection>("/connections", { method: "POST", body: JSON.stringify(input) }),
  updateConnection: (id: string, input: ConnectionInput) =>
    request<Connection>(`/connections/${id}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteConnection: (id: string) => request<{ id: string }>(`/connections/${id}`, { method: "DELETE" }),
  connect: (id: string) => request<Connection>(`/connections/${id}/connect`, { method: "POST" }),
  disconnect: (id: string) => request<unknown>(`/connections/${id}/disconnect`, { method: "POST" }),
  testConnection: (input: ConnectionInput) =>
    request<{ ok: boolean; message: string }>("/connections/test", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  serverInfo: (id: string) => request<Record<string, unknown>>(`/connections/${id}/server`),

  listDatabases: (id: string, opts?: { sizes?: boolean }) =>
    request<DatabaseList>(
      `/connections/${id}/databases${opts?.sizes ? "?sizes=1" : ""}`,
    ),
  createDatabase: (id: string, name: string, collection: string) =>
    post(`/connections/${id}/databases`, { name, collection }),
  dropDatabase: (id: string, db: string) =>
    request<unknown>(`/connections/${id}/databases/${enc(db)}`, { method: "DELETE" }),
  databaseStats: (id: string, db: string, opts?: { fresh?: boolean }) =>
    databaseStatsCache.fetch(
      `${id}:${db}`,
      () =>
        request<Record<string, unknown>>(
          `/connections/${id}/databases/${enc(db)}/stats${opts?.fresh ? "?fresh=1" : ""}`,
        ),
      opts,
    ),

  listDatabaseUsers: (id: string, db?: string) => {
    const query = db ? `?db=${enc(db)}` : ""
    return request<{ users: DatabaseUser[] }>(`/connections/${id}/database-users${query}`)
  },
  createDatabaseUser: (id: string, body: DatabaseUserInput) =>
    request<{ user: string; database: string }>(`/connections/${id}/database-users`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateDatabaseUser: (id: string, user: string, body: DatabaseUserUpdate) =>
    request<{ user: string; database: string }>(
      `/connections/${id}/database-users/${enc(user)}`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),
  deleteDatabaseUser: (id: string, user: string, db: string) =>
    request<{ user: string; database: string }>(
      `/connections/${id}/database-users/${enc(user)}?db=${enc(db)}`,
      { method: "DELETE" },
    ),

  listCollections: (id: string, db: string) =>
    request<CollectionInfo[]>(`/connections/${id}/databases/${enc(db)}/collections`),
  createCollection: (
    id: string,
    db: string,
    body: { name: string; capped?: boolean; size?: number; max?: number },
  ) => post(`/connections/${id}/databases/${enc(db)}/collections`, body),
  dropCollection: (id: string, db: string, col: string) =>
    request<unknown>(`/connections/${id}/databases/${enc(db)}/collections/${enc(col)}`, {
      method: "DELETE",
    }),
  collectionStats: (id: string, db: string, col: string, opts?: { fresh?: boolean }) =>
    statsCache.fetch(
      `${id}:${db}:${col}`,
      () =>
        request<Record<string, unknown>>(
          `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/stats${opts?.fresh ? "?fresh=1" : ""}`,
        ),
      opts,
    ),
  collectionSchema: (id: string, db: string, col: string, opts?: { fresh?: boolean }) =>
    schemaCache.fetch(
      `${id}:${db}:${col}`,
      () =>
        request<SchemaResult>(
          `/connections/${id}/databases/${enc(db)}/collections/${enc(col)}/schema${opts?.fresh ? "?fresh=1" : ""}`,
        ),
      opts,
    ),

}
